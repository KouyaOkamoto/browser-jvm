// クラスの読み込みと呼び出しの解決。NodeとブラウザのWorkerの両方で動く。

import {
  ACC_ABSTRACT,
  ACC_FINAL,
  ACC_INTERFACE,
  ACC_NATIVE,
  ACC_PRIVATE,
  ACC_PROTECTED,
  ACC_PUBLIC,
  ACC_STATIC,
  ACC_SUPER,
  parseClass,
  type ClassFile,
  type Field,
  type MemberRef,
  type Method,
} from "../classfile/parser.ts";
import {
  ALLOCATE,
  exportName,
  INLINE_NATIVES,
  INTRINSICS,
  STATICS,
  STRING_CONSTANTS,
  translateClass,
  type ImportName,
  type TranslatedClass,
  type TranslatedFunction,
} from "../translate/class.ts";
import { findField, translateAccess, translateClone } from "../translate/layout.ts";
import { RAISE, UnimplementedError } from "../translate/method.ts";
import { describeNull } from "../translate/null-message.ts";
import { elementOf } from "../translate/types.ts";
import { createHeap, type ClassInfo, type JavaFunction, type JavaObject } from "./heap.ts";
import { FileSystem, type FileSource } from "./files.ts";
import { Invoker } from "./invoke.ts";
import type { JdkImage } from "./memory.ts";
import { Linkage } from "./method-handles.ts";
import { baseNatives, external, PRIMITIVES, type FieldAccessor, type NativeAccess, type Natives } from "./natives.ts";
import { JAVA_HOME, workingDirectory } from "./system-natives.ts";
import { call, isTask, Running, Thrown, type Reference, type Task } from "./tasks.ts";
import { captureFrames, describeFrame, isHidden, isHiddenMethod, lineOf, MAX_FRAMES, newModuleName, withFullStack, type Frame } from "./trace.ts";

export type { NativeAccess, Natives };

export interface JvmOptions {
  /** 最初から置くファイル。キーは絶対パス。アプリのクラスは、システムプロパティのjava.class.pathに従って、ここから探す */
  files?: Record<string, FileSource>;
  /** JDKのモジュールのクラスを返す。モジュールのパッケージの名前は重ならないので、クラスパスより先に探す */
  findModuleClass?(module: string, name: string): Uint8Array | undefined;
  /** JDKのクラスと資源をまとめたファイル。Javaのコードが、モジュールの中身を探すときに読む */
  jdkImage?: JdkImage;
  /** java.baseのほかのnativeメソッド */
  natives?: (vm: NativeAccess) => Natives;
  /** ファイル記述子への書き込み。1が標準出力、2が標準エラー出力 */
  write?(descriptor: number, bytes: Uint8Array): void;
  /** システムプロパティ。javaコマンドの-Dに当たる */
  properties?: Record<string, string>;
  /** 環境変数。System.getenvの中身 */
  environment?: Record<string, string>;
  /** 制御フローを常に振り分け方式で変換する。変換の確認用 */
  alwaysDispatch?: boolean;
  baseClassCache?: BaseClassCache;
}

/** JDKのクラスを変換した結果。同じ設定のJVMの間で使い回せる */
export interface BaseClassCache {
  files: Map<string, ClassFile>;
  modules: Map<string, CompiledClass>;
}
export const createBaseClassCache = (): BaseClassCache => ({ files: new Map(), modules: new Map() });

interface CompiledClass {
  translated: TranslatedClass;
  module: WebAssembly.Module;
  moduleName: string;
}

export interface ThrowableDescription {
  class: string;
  message: string | null;
  /** addSuppressedで付けた例外。なければ省く */
  suppressed?: ThrowableDescription[][];
  /** 同じ例外をすでに書いた印。なければ省く */
  repeated?: true;
}

/** Javaのプログラムが捕捉しなかった例外 */
export class JavaThrowable extends Error {
  /** 先頭が投げられた例外、以降はその原因 */
  readonly chain: ThrowableDescription[];

  constructor(chain: ThrowableDescription[]) {
    const { class: className, message } = chain[0]!;
    super(message === null ? className : `${className}: ${message}`);
    this.chain = chain;
  }
}

/** まだ実装していない機能が呼ばれた */
export class UnimplementedCall extends Error {
  readonly method: string;
  /** そのとき動いていたJavaのメソッド。printStackTraceと同じ形の行 */
  trace: string[] = [];

  constructor(className: string, methodName: string, reason: string) {
    const method = `${className.replaceAll("/", ".")}.${methodName}`;
    super(`未実装: ${method}: ${reason}`);
    this.method = method;
  }
}

/** 定数や呼び出しの結び付けに失敗したときの例外 */
interface LinkFailure {
  class: string;
  message: string | null;
  cause?: { class: string; message: string | null };
}

/** パッケージが入っているモジュール。loaderがnullなら、ブートストラップクラスローダー */
interface ModuleHome {
  name: string;
  module: JavaObject;
  loader: Reference;
}

/** メソッドと、それを宣言したクラス */
interface Declared {
  owner: LoadedClass;
  method: Method;
}

interface LoadedClass {
  id: number;
  name: string;
  /** 配列ならundefined */
  file?: ClassFile;
  parent?: LoadedClass;
  interfaces: LoadedClass[];
  exports: WebAssembly.Exports;
  functions: ReadonlyMap<number, TranslatedFunction>;
  info: ClassInfo;
  /** 仮想メソッドの番号と中身。名前が同じでも上書きしないメソッドは、別の番号になる */
  slots: Map<string, number>;
  methods: Declared[];
  state: "linked" | "initializing" | "initialized" | "failed";
  /** 初期化に失敗した原因。まだ失敗していなければundefined */
  failure?: JavaObject;
  /** 自分と、すべての親のクラスとインターフェースの名前 */
  ancestors: Set<string>;
}

/**
 * Javaのメソッドが使えるスタックの大きさ (見積もりのバイト数)。
 * Wasm自身のスタックが尽きるより先に、StackOverflowErrorにできる値にする。
 * 決め方はdocs/adr/0003-stack-limit.mdを参照
 */
const STACK_SIZE = 1_000_000;
/** StackOverflowErrorを作る間だけ使える、予備の大きさ */
const RESERVED_STACK = 50_000;

// TypeScriptの標準の型定義にJSPIがないため、使う分だけ宣言する
const jspi = WebAssembly as unknown as { promising(f: JavaFunction): (...args: unknown[]) => Promise<unknown> };

const STRING = "java/lang/String";
const CLASS = "java/lang/Class";
const THROWABLE = "java/lang/Throwable";
const THREAD = "java/lang/Thread";

const isStatic = (method: Method) => (method.flags & ACC_STATIC) !== 0;
const isInterface = (loaded: LoadedClass) => (loaded.file!.flags & ACC_INTERFACE) !== 0;
const packageOf = (name: string) => name.slice(0, name.lastIndexOf("/") + 1);
/** 配列の名前から、要素のクラスの名前を求める。要素が数値ならundefined */
const componentOf = (array: string) =>
  array[1] === "L" ? array.slice(2, -1) : array[1] === "[" ? array.slice(1) : undefined;

export class Jvm {
  readonly #options: JvmOptions;
  readonly #fileSystem: FileSystem;
  /** isJdkは、JDKのモジュールから読んだか、JDKのクラスローダーに定義されたか */
  readonly #files = new Map<string, { file: ClassFile; isJdk: boolean }>();
  readonly #classes = new Map<string, LoadedClass>();
  readonly #classesById: LoadedClass[] = [];
  /** 変換したモジュールの名前からの対応 */
  readonly #classesByModule = new Map<string, LoadedClass>();
  readonly #baseClasses: BaseClassCache;
  readonly #stackLeft = new WebAssembly.Global({ value: "i32", mutable: true }, STACK_SIZE);
  readonly #heap = createHeap(this.#stackLeft);
  readonly #natives: Natives;
  readonly #strings = new Map<string, JavaObject>();
  readonly #mirrors = new Map<LoadedClass, JavaObject>();
  readonly #mirrored = new WeakMap<JavaObject, LoadedClass>();
  /** Throwable.backtraceに入れたオブジェクトから、スタックトレースへの対応 */
  readonly #traces = new WeakMap<JavaObject, Frame<LoadedClass>[]>();
  /** トレースに出さないメソッドの中で投げられた例外の、Throwable.backtrace */
  readonly #thrownInHidden = new WeakSet<JavaObject>();
  readonly #linkage: Linkage;
  /** メソッドハンドルの呼び出し先。heap.tsのsetTargetに渡した番号が添字 */
  readonly #targets: Declared[] = [];
  readonly #invoker = new Invoker();
  /** 名前のあるモジュールのパッケージ。起動の途中でjava.baseから順にできる。キーは "java/util/" の形 */
  readonly #packages = new Map<string, ModuleHome>();
  #hiddenClasses = 0;
  /** Javaのコードがその場で作ったクラス。同じ名前でも、JVMごとに中身が違いうる */
  readonly #generated = new Set<string>();
  readonly #accessors = new Map<string, FieldAccessor>();
  readonly #cloners = new Map<string, JavaFunction>();
  #mainThread: JavaObject | undefined;
  #isBooted = false;
  /** アプリのクラスのクラスローダー。起動の途中でできる */
  #appLoader: Reference = null;
  /** 次のハッシュ値を作る種 */
  #hashSeed = 0x2545f491;
  /** 作っている途中の多次元配列の長さ */
  #dimensions: number[] = [];

  constructor(options: JvmOptions) {
    this.#options = options;
    this.#baseClasses = options.baseClassCache ?? createBaseClassCache();
    const properties = options.properties ?? {};
    this.#fileSystem = new FileSystem({
      workingDirectory: workingDirectory(properties),
      write: (descriptor, bytes) => {
        if (!options.write) throw new UnimplementedCall("java/io/FileOutputStream", "writeBytes", "出力先がない");
        options.write(descriptor, bytes);
      },
    });
    if (options.jdkImage) this.#fileSystem.mount(`${JAVA_HOME}/lib/modules`, options.jdkImage);
    this.#fileSystem.mount("/tmp", { list: () => [] });
    for (const [path, source] of Object.entries(options.files ?? {})) this.#fileSystem.mount(path, source);
    const access = this.#nativeAccess();
    this.#linkage = new Linkage(access);
    this.#natives = { ...baseNatives(access), ...options.natives?.(access) };
  }

  /** mainを呼ぶ。捕捉されなかったJavaの例外は、JavaThrowableとして投げる */
  async runMain(mainClass: string, args: string[] = []): Promise<void> {
    const name = mainClass.replaceAll(".", "/");
    await this.#runTask(
      this.#reportUncaught(
        function* (this: Jvm): Task<void> {
          // クラスがどのモジュールのものかは、起動が終わるまで分からないので、先に起動する
          yield* this.#boot();
          const loaded = this.#link(name, "main");
          const main = this.#findMain(loaded, args);
          yield* this.#initialize(loaded);
          yield call(main.method, "V", ...(main.takesArguments ? [this.#newArray("[Ljava/lang/String;", 0)] : []));
        }.call(this),
      ),
    );
  }

  #findMain(loaded: LoadedClass, args: string[]): { method: JavaFunction; takesArguments: boolean } {
    // Java 25では、引数のないmainとインスタンスのmainも入口になる。引数のあるほうを優先する
    for (const descriptor of ["([Ljava/lang/String;)V", "()V"]) {
      const found = this.#findMethod(loaded, "main", descriptor);
      if (!found || found.method.flags & ACC_PRIVATE) continue;
      if (!isStatic(found.method)) throw new UnimplementedCall(loaded.name, "main", "インスタンスのmain");
      if (args.length > 0) throw new UnimplementedCall(loaded.name, "main", "引数の文字列");
      return { method: this.#functionOf(found)!, takesArguments: descriptor !== "()V" };
    }
    throw new Error(`mainメソッドがない: ${external(loaded.name)}`);
  }

  /** java.baseを使えるようにする。最初のスレッドを作り、System.initPhase1を呼ぶ */
  *#boot(): Task<void> {
    for (const name of [STRING, "java/lang/System", CLASS, "java/lang/ThreadGroup", THREAD]) {
      yield* this.#initialize(this.#link(name, "<clinit>"));
    }
    const system = yield* this.#newObject("java/lang/ThreadGroup", "()V");
    const mainName = yield* this.#newString("main");
    const group = yield* this.#newObject("java/lang/ThreadGroup", "(Ljava/lang/ThreadGroup;Ljava/lang/String;)V", system, mainName);
    // コンストラクタの中でもThread.currentThreadが使われるので、先に登録する
    const threads = this.#link(THREAD, "<init>").exports;
    this.#mainThread = (threads[ALLOCATE] as JavaFunction)() as JavaObject;
    yield call(threads["<init>(Ljava/lang/ThreadGroup;Ljava/lang/String;)V"] as JavaFunction, "V", this.#mainThread, group, mainName);
    const RUNNABLE = 5; // JVM TIの定義 (ALIVE + RUNNABLE)
    const holder = this.#field(THREAD, "holder", "Ljava/lang/Thread$FieldHolder;").get(this.#mainThread) as JavaObject;
    this.#field("java/lang/Thread$FieldHolder", "threadStatus", "I").set(holder, RUNNABLE);
    // リフレクションの準備は、本物もここで済ませる。ReflectionFactoryは、AccessibleObjectの初期化が済んでいる前提で作られている
    yield* this.#initialize(this.#link("java/lang/reflect/Method", "<clinit>"));
    yield* this.#initialize(this.#link("java/lang/ref/Finalizer", "<clinit>"));
    yield call(this.#link("java/lang/System", "initPhase1").exports["initPhase1()V"] as JavaFunction, "V");
    const failure = yield call(this.#link("java/lang/System", "initPhase2").exports["initPhase2(ZZ)I"] as JavaFunction, "i", 1, 1);
    if (failure !== 0) throw new Error("モジュールの準備に失敗した");
    yield call(this.#link("java/lang/System", "initPhase3").exports["initPhase3()V"] as JavaFunction, "V");
    const loader = this.#field("jdk/internal/loader/ClassLoaders", "APP_LOADER", "Ljdk/internal/loader/ClassLoaders$AppClassLoader;").get(null);
    this.#appLoader = loader as JavaObject;
    this.#placeMirrors();
    this.#isBooted = true;
  }

  /** 登録されたシャットダウンフックを動かす。利用者のフックはスレッドなので、あれば「未実装」で落ちる */
  *#shutdown(): Task<void> {
    const loaded = this.#link("java/lang/Shutdown", "shutdown");
    yield* this.#initialize(loaded);
    yield call(loaded.exports["shutdown()V"] as JavaFunction, "V");
  }

  /** クラスが入っている、名前のあるモジュール。なければ、アプリのクラスパスのクラス */
  #homeOf(name: string): ModuleHome | undefined {
    return this.#packages.get(packageOf(name));
  }

  #loaderOf(name: string): Reference {
    const home = this.#homeOf(name);
    return home ? home.loader : this.#isJdk(name) ? null : this.#appLoader;
  }

  #modulePrefix(name: string): string {
    const module = this.#homeOf(name)?.name ?? (this.#isJdk(name) ? "java.base" : undefined);
    return module ? `${module}/` : "";
  }

  /** Classのオブジェクトに、モジュールとクラスローダーを入れる。まだ起動の途中なら、できたときに入れ直す */
  #placeMirror(mirror: JavaObject, name: string): void {
    // 配列は要素の型と同じ所に入る。intなどの型はjava.baseに入る
    const element = name.startsWith("[") ? /^\[+L(.*);$/.exec(name)?.[1] : this.#files.has(name) ? name : undefined;
    const home = this.#homeOf(element ?? "java/lang/Object");
    const loader = element === undefined ? null : this.#loaderOf(element);
    const module = home?.module
      ?? (loader && this.#field("java/lang/ClassLoader", "unnamedModule", "Ljava/lang/Module;").get(loader));
    this.#field(CLASS, "classLoader", "Ljava/lang/ClassLoader;").set(mirror, loader);
    this.#field(CLASS, "module", "Ljava/lang/Module;").set(mirror, module);
  }

  #placeMirrors(): void {
    for (const [loaded, mirror] of this.#mirrors) this.#placeMirror(mirror, loaded.name);
  }

  /** これまでに読み込んだクラスが宣言する、まだ実装していないnativeメソッド */
  missingNatives(): string[] {
    return this.#classesById
      .flatMap(({ name, file }) =>
        (file?.methods ?? []).filter(({ flags }) => flags & ACC_NATIVE).map((method) => `${name}.${exportName(method)}`),
      )
      .filter((key) => !this.#natives[key] && !INTRINSICS[key] && !INLINE_NATIVES.includes(key))
      .sort();
  }

  /** Javaのスレッドは、中断できるようにJSPIのスタックで動かす */
  async #runTask(task: Task<unknown>): Promise<void> {
    this.#stackLeft.value = STACK_SIZE;
    try {
      await jspi.promising(this.#heap.run)(new Running(task));
    } catch (error) {
      if (error instanceof UnimplementedCall) error.trace = this.#describeFrames(captureFrames(this.#classesByModule, error));
      throw error;
    }
  }

  #describeFrames(frames: Frame<LoadedClass>[]): string[] {
    return frames.map((frame) => describeFrame(frame, this.#modulePrefix(frame.owner.name)));
  }

  *#reportUncaught(task: Task<void>): Task<void> {
    try {
      yield* task;
      yield* this.#shutdown();
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      if (!this.#isBooted) {
        const trace = this.#describeFrames(this.#framesOf(error.object));
        const message = this.#text(this.#field(THROWABLE, "detailMessage", "Ljava/lang/String;").get(error.object) as Reference);
        throw new Error([`起動に失敗した: ${this.#classOf(error.object).name}: ${message}`, ...trace].join("\n\tat "));
      }
      let chain: ThrowableDescription[];
      try {
        chain = yield* this.#describe(error.object, new Set());
      } catch (second) {
        // Errorにしておかないと、Wasmの例外のまま外に出て、原因が分からなくなる
        throw second instanceof Thrown ? new Error(`例外を記録している間に、別の例外${this.#classOf(second.object).name}が起きた`) : second;
      }
      // 標準エラー出力への表示も、利用者のハンドラの呼び出しも、java.baseが行う
      try {
        yield this.#virtualCall(this.#mainThread!, "dispatchUncaughtException", "(Ljava/lang/Throwable;)V", error.object);
      } catch (second) {
        // ハンドラが投げた例外は、本物でも捨てられる
        if (!(second instanceof Thrown)) throw second;
      }
      yield* this.#shutdown();
      throw new JavaThrowable(chain);
    }
  }

  /** 例外とその原因を順に並べる。一度書いた例外には印を付け、その先はたどらない */
  *#describe(thrown: JavaObject, seen: Set<JavaObject>): Task<ThrowableDescription[]> {
    const chain: ThrowableDescription[] = [];
    for (let each: Reference = thrown; each; each = yield this.#virtualCall(each, "getCause", "()Ljava/lang/Throwable;")) {
      const message: Reference = yield this.#virtualCall(each, "getMessage", "()Ljava/lang/String;");
      const description: ThrowableDescription = { class: external(this.#classOf(each).name), message: this.#text(message) };
      chain.push(description);
      if (seen.has(each)) {
        description.repeated = true;
        break;
      }
      seen.add(each);
      const suppressed: Reference = yield this.#virtualCall(each, "getSuppressed", "()[Ljava/lang/Throwable;");
      const count = this.#heap.arrayLength(suppressed!);
      for (let i = 0; i < count; i++) {
        const item = this.#heap.getElement("L", suppressed!, i) as JavaObject;
        (description.suppressed ??= []).push(yield* this.#describe(item, seen));
      }
    }
    return chain;
  }

  #virtualCall(object: JavaObject, name: string, descriptor: string, ...args: JavaObject[]) {
    const loaded = this.#classOf(object);
    return call(this.#functionOf(loaded.methods[loaded.slots.get(name + descriptor)!]!)!, descriptor.endsWith("V") ? "V" : "a", object, ...args);
  }

  #classOf(object: JavaObject): LoadedClass {
    return this.#classesById[this.#heap.classId(object)]!;
  }

  /** クラスを初期化する (JVM仕様 5.5)。スレッドが1つなので、ほかのスレッドを待つ手順はまだない */
  *#initialize(loaded: LoadedClass): Task<void> {
    if (loaded.state === "initialized" || loaded.state === "initializing") return;
    if (loaded.state === "failed") {
      const error = yield* this.#newThrowable("java/lang/NoClassDefFoundError", `Could not initialize class ${external(loaded.name)}`);
      const { owner, method } = this.#findMethod(this.#link(THROWABLE, "<clinit>"), "initCause", "(Ljava/lang/Throwable;)Ljava/lang/Throwable;")!;
      yield call(this.#functionOf({ owner, method })!, "a", error, loaded.failure!);
      throw new Thrown(error);
    }
    loaded.state = "initializing";
    try {
      (loaded.exports[STRING_CONSTANTS] as JavaFunction)();
      for (const parent of this.#parentsToInitialize(loaded)) yield* this.#initialize(parent);
      const initializer = loaded.exports["<clinit>()V"] as JavaFunction | undefined;
      if (initializer) yield call(initializer, "V");
      if (loaded.name === "jdk/internal/misc/UnsafeConstants") this.#defineUnsafeConstants(loaded.name);
      loaded.state = "initialized";
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      loaded.failure = yield* this.#recordFailure(error.object);
      loaded.state = "failed";
      if (this.#isSubclass(this.#classOf(error.object).name, "java/lang/Error")) throw error;
      throw new Thrown(yield* this.#newObject("java/lang/ExceptionInInitializerError", "(Ljava/lang/Throwable;)V", error.object));
    }
  }

  /** このクラスの定数は、JVMが値を入れると決められている */
  #defineUnsafeConstants(name: string): void {
    for (const [field, value] of Object.entries({ ADDRESS_SIZE0: 8, PAGE_SIZE: 4096 })) this.#field(name, field, "I").set(null, value);
    this.#field(name, "UNALIGNED_ACCESS", "Z").set(null, 1);
  }

  /** 後でNoClassDefFoundErrorの原因にする例外。もとの例外のクラス、メッセージ、スタックトレースを写す */
  *#recordFailure(thrown: JavaObject): Task<JavaObject> {
    const message = this.#text(this.#field(THROWABLE, "detailMessage", "Ljava/lang/String;").get(thrown) as Reference);
    const cause = external(this.#classOf(thrown).name) + (message === null ? "" : `: ${message}`);
    const record = yield* this.#newThrowable("java/lang/ExceptionInInitializerError", `Exception ${cause} [in thread "main"]`);
    for (const [name, descriptor] of [["backtrace", "Ljava/lang/Object;"], ["depth", "I"]] as const) {
      const { get, set } = this.#field(THROWABLE, name, descriptor);
      set(record, get(thrown));
    }
    return record;
  }

  *#newObject(className: string, constructor: string, ...args: Reference[]): Task<JavaObject> {
    const loaded = this.#link(className, "<init>");
    yield* this.#initialize(loaded);
    const object = (loaded.exports[ALLOCATE] as JavaFunction)() as JavaObject;
    yield call(loaded.exports[`<init>${constructor}`] as JavaFunction, "V", object, ...args);
    return object;
  }

  *#newThrowable(className: string, message: string | null): Task<JavaObject> {
    if (message === null) return yield* this.#newObject(className, "()V");
    return yield* this.#newObject(className, "(Ljava/lang/String;)V", yield* this.#newString(message));
  }

  *#throwNew(className: string, message: string | null): Task<never> {
    throw new Thrown(yield* this.#newThrowable(className, message));
  }

  *#throwStackOverflow(): Task<never> {
    const left = this.#stackLeft.value;
    this.#stackLeft.value = RESERVED_STACK;
    const error = yield* this.#newThrowable("java/lang/StackOverflowError", null);
    this.#stackLeft.value = left;
    throw new Thrown(error);
  }

  /** JavaScriptから使う、1つのフィールドの読み書き */
  #field(className: string, name: string, descriptor: string): FieldAccessor {
    const key = `${className}.${name} ${descriptor}`;
    let accessor = this.#accessors.get(key);
    if (!accessor) {
      const found = findField((each) => this.#find(each), { className, name, descriptor, isInterface: false });
      if (!found) throw new Error(`フィールド${key}がない`);
      this.#accessors.set(key, (accessor = this.#accessorOf(found.owner, found.field)));
    }
    return accessor;
  }

  #accessorOf(owner: ClassFile, field: Field): FieldAccessor {
    const module = new WebAssembly.Module(translateAccess((each) => this.#find(each), owner, field));
    const { get, set } = new WebAssembly.Instance(module).exports as Record<"get" | "set", JavaFunction>;
    const { descriptor } = field;
    if (!(field.flags & ACC_STATIC)) return { descriptor, get, set };
    const statics = () => (this.#link(owner.name, "<clinit>").exports[STATICS] as JavaFunction)();
    return { descriptor, get: () => get(statics()), set: (_, value) => void set(statics(), value) };
  }

  #cloneObject(object: JavaObject): JavaObject {
    const { name, file } = this.#classOf(object);
    if (!file) return this.#heap.cloneArray(elementOf(name.slice(1)), object);
    let clone = this.#cloners.get(name);
    if (!clone) {
      const module = new WebAssembly.Module(translateClone((each) => this.#find(each), file));
      this.#cloners.set(name, (clone = new WebAssembly.Instance(module).exports.clone as JavaFunction));
    }
    return clone(object) as JavaObject;
  }

  /** ハッシュ値は、初めて聞かれたときに決めてヘッダに書く */
  #identityHash(object: JavaObject): number {
    let hash = this.#heap.hash(object);
    while (hash === 0) {
      let seed = this.#hashSeed;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      this.#hashSeed = seed;
      hash = seed & 0x7fffffff;
      this.#heap.setHash(object, hash);
    }
    return hash;
  }

  /** Latin-1で書ければ1文字1バイト、書けなければUTF-16のリトルエンディアンで持つ (java.lang.Stringと同じ) */
  #makeString(text: string): JavaObject {
    const isLatin1 = !/[^\0-\xff]/.test(text);
    const length = isLatin1 ? text.length : 2 * text.length;
    const value = this.#newArray("[B", length);
    for (let i = 0; i < length; i++) {
      const byte = isLatin1 ? text.charCodeAt(i) : text.charCodeAt(i >> 1) >> (8 * (i & 1));
      this.#heap.setElement("B", value, i, byte);
    }
    const string = (this.#link(STRING, "<init>").exports[ALLOCATE] as JavaFunction)() as JavaObject;
    this.#field(STRING, "value", "[B").set(string, value);
    this.#field(STRING, "coder", "B").set(string, isLatin1 ? 0 : 1);
    return string;
  }

  *#newString(text: string): Task<JavaObject> {
    yield* this.#initialize(this.#link(STRING, "<init>"));
    return this.#makeString(text);
  }

  #text(string: Reference): string | null {
    if (string === null) return null;
    const value = this.#field(STRING, "value", "[B").get(string) as JavaObject;
    const bytes = Uint8Array.from({ length: this.#heap.arrayLength(value) }, (_, i) => this.#heap.getElement("B", value, i) as number);
    const isLatin1 = this.#field(STRING, "coder", "B").get(string) === 0;
    let text = "";
    for (let i = 0; i < bytes.length; i += isLatin1 ? 1 : 2) {
      text += String.fromCharCode(isLatin1 ? bytes[i]! : bytes[i]! | (bytes[i + 1]! << 8));
    }
    return text;
  }

  /** 同じ中身の文字列の定数は、どのクラスでも同じオブジェクトになる */
  #intern(text: string, string?: JavaObject): JavaObject {
    let known = this.#strings.get(text);
    if (!known) this.#strings.set(text, (known = string ?? this.#makeString(text)));
    return known;
  }

  #mirrorOf(loaded: LoadedClass): JavaObject {
    let mirror = this.#mirrors.get(loaded);
    if (!mirror) {
      mirror = (this.#link(CLASS, "<init>").exports[ALLOCATE] as JavaFunction)() as JavaObject;
      this.#mirrors.set(loaded, mirror);
      this.#mirrored.set(mirror, loaded);
      this.#placeMirror(mirror, loaded.name);
      this.#field(CLASS, "modifiers", "C").set(mirror, this.#modifiersOf(loaded));
      this.#field(CLASS, "primitive", "Z").set(mirror, Number(!loaded.file && !loaded.name.startsWith("[")));
      if (loaded.name.startsWith("[")) {
        this.#field(CLASS, "componentType", "Ljava/lang/Class;").set(mirror, this.#mirrorOf(this.#componentOf(loaded)));
      }
    }
    return mirror;
  }

  /** Class.getModifiersが返す値。配列は、要素の型の公開範囲を受け継ぐ */
  #modifiersOf(loaded: LoadedClass): number {
    if (loaded.file) {
      const inner = loaded.file.innerClasses.find(({ className }) => className === loaded.name);
      return (inner?.flags ?? loaded.file.flags) & ~ACC_SUPER;
    }
    const isArray = loaded.name.startsWith("[");
    const access = isArray ? this.#modifiersOf(this.#componentOf(loaded)) & (ACC_PUBLIC | ACC_PRIVATE | ACC_PROTECTED) : ACC_PUBLIC;
    return access | ACC_FINAL | ACC_ABSTRACT;
  }

  #componentOf({ name }: LoadedClass): LoadedClass {
    const component = componentOf(name);
    return component === undefined ? this.#primitive(PRIMITIVES[name[1]!]!) : this.#link(component, "<clinit>");
  }

  /** intなどの型。Classのオブジェクトと配列の要素の型としてだけ使う */
  #primitive(name: string): LoadedClass {
    return this.#classes.get(name) ?? this.#register({
      id: this.#classesById.length, name, interfaces: [], exports: {}, functions: new Map(), state: "initialized",
      info: null!, slots: new Map(), methods: [], ancestors: new Set([name]),
    });
  }

  #framesOf(throwable: JavaObject): Frame<LoadedClass>[] {
    const backtrace = this.#field(THROWABLE, "backtrace", "Ljava/lang/Object;").get(throwable) as Reference;
    return (backtrace && this.#traces.get(backtrace)) ?? [];
  }

  #fillInStackTrace(throwable: JavaObject): void {
    const frames = captureFrames(this.#classesByModule);
    // 例外を作っている途中のメソッドは、本物のトレースにも出ない
    let first = frames.findIndex(({ method }) => method.name !== "fillInStackTrace");
    while (frames[first]?.method.name === "<init>" && frames[first]!.owner.ancestors.has(THROWABLE)) first++;
    const trace = first < 0 ? [] : frames.slice(first).filter((frame) => !isHidden(frame)).slice(0, MAX_FRAMES);
    const backtrace = (this.#link("java/lang/Object", "<init>").exports[ALLOCATE] as JavaFunction)() as JavaObject;
    this.#traces.set(backtrace, trace);
    if (frames.slice(first, first + 1).some(isHidden)) this.#thrownInHidden.add(backtrace);
    this.#field(THROWABLE, "backtrace", "Ljava/lang/Object;").set(throwable, backtrace);
    this.#field(THROWABLE, "depth", "I").set(throwable, trace.length);
  }

  #nativeAccess(): NativeAccess {
    return {
      text: (string) => this.#text(string),
      newString: (text) => this.#newString(text),
      throwNew: (className, message) => this.#throwNew(className, message),
      classNameOf: (object) => this.#classOf(object).name,
      mirrorOf: (className) => this.#mirrorOf(this.#link(className, "<clinit>")),
      typeMirror: (descriptor) => {
        const primitive = descriptor === "V" ? "void" : PRIMITIVES[descriptor];
        return this.#mirrorOf(primitive ? this.#primitive(primitive) : this.#link(descriptor.replace(/^L(.*);$/, "$1"), "<clinit>"));
      },
      descriptorOf: (mirror) => {
        const { name, file } = this.#mirrored.get(mirror)!;
        if (file) return `L${name};`;
        return name.startsWith("[") ? name : name === "void" ? "V" : Object.keys(PRIMITIVES).find((key) => PRIMITIVES[key] === name)!;
      },
      primitiveMirror: (name) => this.#mirrorOf(this.#primitive(name)),
      mirroredName: (mirror) => this.#mirrored.get(mirror)!.name,
      isSubclass: (from, to) => this.#isSubclass(from, to),
      arrayLength: (array) => this.#heap.arrayLength(array),
      newArray: (name, length) => this.#newArray(name, length),
      copyArray: (from, ...rest) => this.#heap.copyElements(elementOf(this.#classOf(from).name.slice(1)), from, ...rest),
      arrayItem: (array, index) => this.#heap.getElement("L", array, index) as Reference,
      setField: (object, className, name, descriptor, value) => void this.#field(className, name, descriptor).set(object, value),
      setStatic: (className, name, descriptor, value) => this.#field(className, name, descriptor).set(null, value),
      getField: (object, className, name, descriptor) => this.#field(className, name, descriptor).get(object),
      findField: (className, name, descriptor) => findField((each) => this.#find(each), { className, name, descriptor, isInterface: false }),
      findMethod: (className, name, descriptor) => {
        const found = this.#findMethod(this.#link(className, name), name, descriptor);
        return found && { owner: found.owner.file!, method: found.method };
      },
      setTarget: (resolved, owner, method, virtualClass) => {
        const declared = { owner: this.#link(owner, method.name), method };
        const slot = virtualClass === undefined ? -1 : this.#slotOf(this.#link(virtualClass, method.name), declared);
        this.#heap.setTarget(resolved, this.#functionOf(declared) ?? null, slot, this.#targets.push(declared) - 1);
      },
      targetMethod: (resolved) => this.#heap.targetMethod(resolved),
      defineHiddenClass: (bytes, host, isNestmate) => this.#defineHiddenClass(bytes, host, isNestmate),
      defineClass: (bytes, loader) => this.#defineClass(bytes, loader),
      construct: (className, descriptor, ...args) => this.#newObject(className, descriptor, ...args),
      invokeAny: (...args) => this.#invoker.invoke(...args),
      selectMethod: (className, method, receiver) => {
        const declared = { owner: this.#link(className, method.name), method };
        return receiver ? this.#lookup(declared, this.#classOf(receiver)) : this.#functionOf(declared)!;
      },
      describeModules: (a, b) => this.#describeModules(a, b),
      accessField: (className, field) => this.#field(className, field.name, field.descriptor),
      element: (array, index) => this.#heap.getElement(elementOf(this.#classOf(array).name.slice(1)), array, index),
      setElement: (array, index, value) => this.#heap.setElement(elementOf(this.#classOf(array).name.slice(1)), array, index, value),
      intern: (text, string) => this.#intern(text, string),
      identityHash: (object) => this.#identityHash(object),
      cloneObject: (object) => this.#cloneObject(object),
      invoke: function* (this: Jvm, object: JavaObject, name: string, descriptor: string, ...args: JavaObject[]): Task<Reference> {
        return yield this.#virtualCall(object, name, descriptor, ...args);
      }.bind(this),
      invokeStatic: function* (this: Jvm, className: string, name: string, descriptor: string, ...args: (Reference | number)[]): Task<Reference> {
        const loaded = this.#link(className, name);
        yield* this.#initialize(loaded);
        return yield call(loaded.exports[name + descriptor] as JavaFunction, "a", ...args);
      }.bind(this),
      initialize: (className) => this.#initialize(this.#link(className, "<clinit>")),
      isInitialized: (className) => this.#link(className, "<clinit>").state === "initialized",
      classFile: (className) => this.#classes.get(className)?.file,
      hasClass: (className) => {
        const element = className.startsWith("[") ? className.replace(/^\[+/, "") : `L${className};`;
        const exists = element in PRIMITIVES || (/^L.+;$/.test(element) && this.#parse(element.slice(1, -1)) !== undefined);
        if (exists) this.#link(className, "<clinit>");
        return exists;
      },
      allocate: (className) => (this.#link(className, "<init>").exports[ALLOCATE] as JavaFunction)() as JavaObject,
      callers: () => captureFrames(this.#classesByModule).filter((frame) => !isHiddenMethod(frame)).map(({ owner }) => owner.name),
      currentThread: () => this.#mainThread!,
      isBooted: () => this.#isBooted,
      files: this.#fileSystem,
      environment: this.#options.environment ?? {},
      properties: this.#options.properties ?? {},
      jdkImage: this.#options.jdkImage,
      defineModule: (name, module, loader, packages) => {
        for (const each of packages) this.#packages.set(`${each}/`, { name, module, loader });
        if (name === "java.base") this.#placeMirrors();
      },
      isInModule: (className) => this.#homeOf(className) !== undefined,
      appLoader: () => this.#appLoader,
      moduleVersions: new Map(),
      loaderOf: (className) => this.#loaderOf(className),
      unimplemented: (className, method, reason) => {
        throw withFullStack(() => new UnimplementedCall(className, method, reason));
      },
      fillInStackTrace: (throwable) => this.#fillInStackTrace(throwable),
      framesOf: (backtrace) =>
        (this.#traces.get(backtrace) ?? []).map((frame) => ({
          className: frame.owner.name,
          methodName: frame.method.name,
          fileName: frame.owner.file!.sourceFile,
          line: frame.method.flags & ACC_NATIVE ? "native" : lineOf(frame),
        })),
      describeNull: (throwable) => {
        const backtrace = this.#field(THROWABLE, "backtrace", "Ljava/lang/Object;").get(throwable) as Reference;
        // 先頭のフレームは、例外を投げた場所ではない
        if (backtrace && this.#thrownInHidden.has(backtrace)) return undefined;
        const frame = this.#framesOf(throwable)[0];
        return frame?.method.code && describeNull(frame.owner.file!, frame.method, frame.at);
      },
    };
  }

  /** 変換に使うクラスを探す */
  #find(name: string): ClassFile {
    const found = this.#parse(name);
    if (!found) throw new UnimplementedError(`クラス${name}が見つからない`);
    return found;
  }

  #isJdk(name: string): boolean {
    return this.#files.get(name)?.isJdk ?? false;
  }

  #readFromClassPath(name: string): Uint8Array | undefined {
    for (const entry of (this.#options.properties?.["java.class.path"] ?? "").split(":")) {
      const directory = this.#fileSystem.lookup(entry || ".");
      if (directory?.kind === "file") throw new UnimplementedCall(CLASS, "forName0", `クラスパスのjar: ${entry}`);
      const file = directory && this.#fileSystem.lookup(`${entry || "."}/${name}.class`);
      if (file?.kind === "file") return this.#fileSystem.contentOf(file);
    }
    return undefined;
  }

  /** classファイルを読むだけで、変換はしない */
  #parse(name: string): ClassFile | undefined {
    const known = this.#files.get(name);
    if (known) return known.file;
    const cached = this.#baseClasses.files.get(name);
    if (cached) {
      this.#files.set(name, { file: cached, isJdk: true });
      return cached;
    }
    const home = this.#homeOf(name);
    // java.baseのモジュールができるまでは、どのパッケージがjava.baseのものか分からない
    const module = home?.name ?? (this.#packages.size === 0 ? "java.base" : undefined);
    const found = module && this.#options.findModuleClass?.(module, name);
    const bytes = found || (home ? undefined : this.#readFromClassPath(name));
    if (!bytes) return undefined;
    const file = parseClass(bytes);
    if (file.name !== name) throw new Error(`${name}のファイルに別のクラス${file.name}が入っている`);
    if (found) this.#baseClasses.files.set(name, file);
    this.#files.set(name, { file, isJdk: Boolean(found) });
    return file;
  }

  /** 名前で探せないクラスを作る。JVMの中では、classファイルの名前に使えない文字を挟んだ、重ならない名前で区別する */
  #defineHiddenClass(bytes: Uint8Array, host: string, isNestmate: boolean): string {
    const file = parseClass(bytes, `.0x${(++this.#hiddenClasses).toString(16).padStart(16, "0")}`);
    if (isNestmate) file.nestHost = this.#find(host).nestHost ?? host;
    return this.#addGenerated(file, this.#isJdk(host));
  }

  /** loaderは、nullかアプリのクラスローダー */
  *#defineClass(bytes: Uint8Array, loader: Reference): Task<string> {
    const file = parseClass(bytes);
    if (this.#parse(file.name)) {
      yield* this.#throwNew(
        "java/lang/LinkageError", `loader '${loader === null ? "bootstrap" : "app"}' attempted duplicate class definition for ${external(file.name)}.` +
          ` (${external(file.name)} is in ${this.#moduleOf(file.name)})`,
      );
    }
    return this.#addGenerated(file, loader === null);
  }

  #addGenerated(file: ClassFile, isJdk: boolean): string {
    this.#generated.add(file.name);
    this.#files.set(file.name, { file, isJdk });
    this.#link(file.name, "<clinit>");
    return file.name;
  }

  /** callerは、見つからないときのエラーに書くメソッドの名前 */
  #link(name: string, caller: string): LoadedClass {
    const known = this.#classes.get(name);
    if (known) return known;
    if (name.startsWith("[")) return this.#linkArray(name);
    const file = this.#parse(name);
    if (!file) throw new UnimplementedCall(name, caller, `クラス${name}が見つからない`);
    const parent = file.superName === null ? undefined : this.#link(file.superName, caller);
    const interfaces = file.interfaces.map((each) => this.#link(each, caller));

    const id = this.#classesById.length;
    const { translated, module, moduleName } = this.#compile(file);
    const { run, thrown, deferred } = this.#heap;
    const { exports } = new WebAssembly.Instance(module, {
      // 標準の型定義は、WebAssembly.Tagをインポートできる値に含めていない
      jvm: { ...this.#imports(file, translated), stackLeft: this.#stackLeft, run, ...({ thrown, deferred } as {}) },
      native: Object.fromEntries(translated.natives.map((method, i) => [String(i), this.#bindNative(name, method)])),
    });
    const ancestors = new Set([name, ...[parent, ...interfaces].flatMap((each) => [...(each?.ancestors ?? [])])]);
    const loaded: LoadedClass = {
      id, name, file, parent, interfaces, exports, ancestors, functions: translated.functions,
      info: null!, slots: new Map(parent?.slots), methods: [...(parent?.methods ?? [])], state: "linked",
    };
    if (!isInterface(loaded)) this.#fillMethods(loaded);
    this.#classesByModule.set(moduleName, loaded);
    return this.#register(loaded);
  }

  #compile(file: ClassFile): CompiledClass {
    const isShared = this.#isJdk(file.name) && !this.#generated.has(file.name);
    const cached = isShared ? this.#baseClasses.modules.get(file.name) : undefined;
    if (cached) return cached;
    const moduleName = newModuleName();
    const translated = translateClass(file, (each) => this.#find(each), { alwaysDispatch: this.#options.alwaysDispatch, moduleName });
    const compiled = { translated, module: new WebAssembly.Module(translated.bytes), moduleName };
    if (isShared) this.#baseClasses.modules.set(file.name, compiled);
    return compiled;
  }

  /** 配列のクラス。メソッドはjava.lang.Objectのものだけを持つ */
  #linkArray(name: string): LoadedClass {
    const parent = this.#link("java/lang/Object", "<clinit>");
    return this.#register({
      id: this.#classesById.length, name, parent, interfaces: [], exports: {}, functions: new Map(), state: "initialized",
      info: null!, slots: parent.slots, methods: parent.methods,
      ancestors: new Set([name, "java/lang/Object", "java/lang/Cloneable", "java/io/Serializable"]),
    });
  }

  #register(loaded: LoadedClass): LoadedClass {
    loaded.info = this.#heap.newClass(loaded.id, loaded.methods.length);
    loaded.methods.forEach((declared, slot) => {
      const method = this.#functionOf(declared);
      if (method) this.#heap.setMethod(loaded.info, slot, method);
    });
    this.#classes.set(loaded.name, loaded);
    this.#classesById.push(loaded);
    return loaded;
  }

  /** 抽象メソッドならundefined */
  #functionOf({ owner, method }: Declared): JavaFunction | undefined {
    return owner.exports[exportName(method)] as JavaFunction | undefined;
  }

  /** 仮想メソッドの表に、自分のメソッドとインターフェースのメソッドを入れる (JVM仕様 5.4.5、5.4.6) */
  #fillMethods(loaded: LoadedClass): void {
    const { slots, methods } = loaded;
    for (const method of loaded.file!.methods) {
      if (isStatic(method) || method.name === "<init>") continue;
      const declared = { owner: loaded, method };
      if (method.flags & ACC_PRIVATE) {
        slots.set(`${loaded.name}.${exportName(method)}`, methods.push(declared) - 1);
        continue;
      }
      const key = exportName(method);
      // 別のパッケージの見えないメソッドが間に挟まると、同じ名前の番号が2つ以上ある
      const overridden = !slots.has(key) ? [] : methods.flatMap(({ owner, method: inherited }, slot) => {
        const isVisible =
          exportName(inherited) === key &&
          !(inherited.flags & ACC_PRIVATE) &&
          ((inherited.flags & (ACC_PUBLIC | ACC_PROTECTED)) !== 0 || packageOf(owner.name) === packageOf(loaded.name));
        return isVisible ? [slot] : [];
      });
      for (const slot of overridden) methods[slot] = declared;
      slots.set(key, overridden.at(-1) ?? methods.push(declared) - 1);
    }
    for (const name of loaded.ancestors) {
      const parent = name === loaded.name ? loaded : this.#classes.get(name)!;
      if (!isInterface(parent)) continue;
      for (const method of parent.file!.methods) {
        if (isStatic(method) || method.flags & ACC_PRIVATE) continue;
        const slot = slots.get(exportName(method));
        // クラスが宣言したメソッドは、インターフェースより優先される
        if (slot !== undefined && !isInterface(methods[slot]!.owner)) continue;
        const selected = this.#selectDefault(loaded, method) ?? { owner: parent, method };
        if (slot === undefined) slots.set(exportName(method), methods.push(selected) - 1);
        else methods[slot] = selected;
      }
    }
  }

  /** 親のインターフェースのうち、一番下のものが持つ中身のあるメソッドを選ぶ */
  #selectDefault(loaded: LoadedClass, { name, descriptor }: Method): Declared | undefined {
    const candidates: Declared[] = [];
    for (const each of loaded.ancestors) {
      const owner = this.#classes.get(each);
      if (!owner || !isInterface(owner)) continue;
      const method = owner.file!.methods.find((m) => m.name === name && m.descriptor === descriptor);
      if (method && !isStatic(method) && !(method.flags & ACC_PRIVATE)) candidates.push({ owner, method });
    }
    const lowest = candidates.filter(
      ({ owner }) => !candidates.some((other) => other.owner !== owner && other.owner.ancestors.has(owner.name)),
    );
    const concrete = lowest.filter(({ method }) => !(method.flags & ACC_ABSTRACT));
    return concrete.length === 1 ? concrete[0] : undefined;
  }

  /** クラスの親の鎖、次にインターフェースの順に探す (JVM仕様 5.4.3.3、5.4.3.4) */
  #findMethod(loaded: LoadedClass, name: string, descriptor: string): Declared | undefined {
    for (let owner: LoadedClass | undefined = loaded; owner; owner = owner.parent) {
      const method = owner.file?.methods.find((m) => m.name === name && m.descriptor === descriptor);
      if (method) return { owner, method };
    }
    for (const each of loaded.ancestors) {
      const owner = this.#classes.get(each);
      const method = owner?.file?.methods.find((m) => m.name === name && m.descriptor === descriptor);
      if (owner && method && !isStatic(method)) return this.#selectDefault(loaded, method) ?? { owner, method };
    }
    return undefined;
  }

  /** 仮想メソッドの番号 */
  #slotOf(loaded: LoadedClass, { owner, method }: Declared): number {
    return loaded.slots.get(method.flags & ACC_PRIVATE ? `${owner.name}.${exportName(method)}` : exportName(method))!;
  }

  /** インターフェースのメソッドを、オブジェクトのクラスから探す */
  #lookup(resolved: Declared, loaded: LoadedClass): JavaFunction {
    const slot = loaded.slots.get(exportName(resolved.method));
    const selected = resolved.method.flags & ACC_PRIVATE || slot === undefined ? resolved : loaded.methods[slot]!;
    const method = this.#functionOf(selected);
    if (!method) throw new UnimplementedCall(loaded.name, resolved.method.name, "中身のないメソッドの呼び出し");
    return method;
  }

  /**
   * 定数や呼び出しの結び付けが失敗したら、次からは同じクラスとメッセージの例外を作り直して投げる (JVM仕様 5.4.3)。
   * 覚えるのはLinkageErrorだけで、ほかの例外なら次もやり直す
   */
  *#linkOnce(failures: Map<string, LinkFailure>, key: string, resolve: () => Task<unknown>): Task<unknown> {
    const describe = (object: JavaObject) => ({
      class: this.#classOf(object).name,
      message: this.#text(this.#field(THROWABLE, "detailMessage", "Ljava/lang/String;").get(object) as Reference),
    });
    const failure = failures.get(key);
    if (failure) {
      const error = yield* this.#newThrowable(failure.class, failure.message);
      const { cause } = failure;
      if (cause) {
        const again = this.#loaderOf(cause.class) === null
          ? yield* this.#newThrowable(cause.class, cause.message)
          : yield* this.#newThrowable("java/lang/NoClassDefFoundError", cause.class);
        this.#field(THROWABLE, "cause", "Ljava/lang/Throwable;").set(error, again);
      }
      throw new Thrown(error);
    }
    try {
      return yield* resolve();
    } catch (error) {
      if (!(error instanceof Thrown) || !this.#isSubclass(this.#classOf(error.object).name, "java/lang/LinkageError")) throw error;
      const cause = this.#field(THROWABLE, "cause", "Ljava/lang/Throwable;").get(error.object) as Reference;
      // 本物は、定数のときだけ、原因を1段だけ残す。利用者のクラスの原因は、見つからないクラスになる
      const isKept = key.startsWith("constant") && cause !== null && cause !== error.object;
      failures.set(key, { ...describe(error.object), cause: isKept ? describe(cause) : undefined });
      throw error;
    }
  }

  #resolve(target: MemberRef): Declared {
    const found = this.#findMethod(this.#link(target.className, target.name), target.name, target.descriptor);
    if (!found) throw new UnimplementedCall(target.className, target.name, `メソッド${exportName(target)}が見つからない`);
    return found;
  }

  #imports(
    file: ClassFile,
    { references, classNames, callSites, unimplemented }: ReturnType<typeof translateClass>,
  ): Record<ImportName, JavaFunction> {
    const { name, constants } = file;
    const linked = new Map<number, { method: JavaFunction; appendix: Reference }>();
    /** 前に失敗した定数と呼び出しの例外 */
    const failures = new Map<string, LinkFailure>();
    const once = (key: string, resolve: () => Task<unknown>) => new Running(this.#linkOnce(failures, key, resolve));
    const classAt = (index: number) => this.#link(classNames[index]!, "<clinit>");
    const raise = (className: string, message: string | null) => new Running(this.#throwNew(`java/lang/${className}`, message));
    return {
      raise: (kind: number) => {
        if (kind === RAISE.stackOverflow) return new Running(this.#throwStackOverflow());
        return kind === RAISE.arithmetic ? raise("ArithmeticException", "/ by zero") : raise("NullPointerException", null);
      },
      raiseIndex: (index: number, length: number) =>
        raise("ArrayIndexOutOfBoundsException", `Index ${index} out of bounds for length ${length}`),
      raiseNegativeSize: (size: number) => raise("NegativeArraySizeException", String(size)),
      raiseCast: (from: number, to: number) =>
        raise("ClassCastException", this.#castMessage(this.#classesById[from]!.name, classNames[to]!)),
      raiseStore: (value: number) => raise("ArrayStoreException", external(this.#classesById[value]!.name)),
      unimplemented: (index: number) => {
        const { method, reason } = unimplemented[index]!;
        throw withFullStack(() => new UnimplementedCall(name, method.name, reason));
      },
      // JavaScriptの%は、Javaのdoubleの%と同じ定義
      remainder: (a: number, b: number) => a % b,
      resolve: (index: number) => {
        const target = references[index]!;
        const found = this.#resolve(target);
        if (isStatic(found.method) !== target.isStatic) {
          throw new UnimplementedCall(target.className, target.name, "staticかどうかが違うメソッドの呼び出し");
        }
        const method = this.#functionOf(found);
        if (!method) throw new UnimplementedCall(target.className, target.name, "抽象メソッドの呼び出し");
        return method;
      },
      slot: (index: number) => {
        const target = references[index]!;
        return this.#slotOf(this.#link(target.className, target.name), this.#resolve(target));
      },
      lookup: (index: number, classId: number) => this.#lookup(this.#resolve(references[index]!), this.#classesById[classId]!),
      lookupTarget: (id: number, classId: number) => this.#lookup(this.#targets[id]!, this.#classesById[classId]!),
      constant: (index: number) => once(`constant ${index}`, () => this.#linkage.constant(file, index)),
      link: (site: number) =>
        once(`site ${site}`, function* (this: Jvm): Task<void> {
          const found = yield* this.#linkage.callSite(file, callSites[site]!);
          // 結び付けている間に、同じ命令が先に結び付いていたら、そちらを使う
          if (!linked.has(site)) linked.set(site, found);
        }.bind(this)),
      linkedMethod: (site: number) => linked.get(site)!.method,
      appendix: (site: number) => linked.get(site)!.appendix,
      classOf: (index: number) => classAt(index).info,
      initialize: (index: number) => new Running(this.#initialize(classAt(index))),
      isInitialized: (index: number) => Number(classAt(index).state === "initialized"),
      staticsOf: (index: number) => (classAt(index).exports[STATICS] as JavaFunction)(),
      string: (index: number) => this.#intern(constants.utf8(index)),
      mirror: (index: number) => this.#mirrorOf(classAt(index)),
      intResult: (task: Running) => task.result,
      longResult: (task: Running) => task.result,
      floatResult: (task: Running) => task.result,
      doubleResult: (task: Running) => task.result,
      isSubclass: (from: number, to: number) => Number(this.#isSubclass(this.#classesById[from]!.name, classNames[to]!)),
      canStore: (value: number, array: number) => {
        const component = componentOf(this.#classesById[array]!.name)!;
        return Number(this.#isSubclass(this.#classesById[value]!.name, component));
      },
      cloneArray: (array: JavaObject) => {
        const { name: arrayName } = this.#classOf(array);
        return this.#heap.cloneArray(elementOf(arrayName.slice(1)), array);
      },
      pushDimension: (length: number) => void this.#dimensions.push(length),
      newMultiArray: (index: number) => {
        const dimensions = this.#dimensions;
        this.#dimensions = [];
        const negative = dimensions.find((length) => length < 0);
        if (negative !== undefined) return this.#heap.defer(raise("NegativeArraySizeException", String(negative)));
        return this.#newMultiArray(classNames[index]!, dimensions);
      },
    };
  }

  /** クラスなら親クラスを、次に中身のあるインスタンスメソッドを持つ親のインターフェースを初期化する (JVM仕様 5.5) */
  #parentsToInitialize(loaded: LoadedClass): LoadedClass[] {
    if (isInterface(loaded)) return [];
    const found = loaded.parent ? [loaded.parent] : [];
    const visit = (each: LoadedClass) => {
      each.interfaces.forEach(visit);
      if (each.file!.methods.some((m) => !(m.flags & (ACC_ABSTRACT | ACC_STATIC)))) found.push(each);
    };
    loaded.interfaces.forEach(visit);
    return found;
  }

  /** 名前だけで調べる。必要なクラスはここで読み込む */
  #isSubclass(from: string, to: string): boolean {
    if (from === to) return true;
    const [fromComponent, toComponent] = [from, to].map((name) => (name.startsWith("[") ? componentOf(name) : undefined));
    if (fromComponent !== undefined && toComponent !== undefined) return this.#isSubclass(fromComponent, toComponent);
    return this.#link(from, "<clinit>").ancestors.has(to);
  }

  #newArray(name: string, length: number): JavaObject {
    return this.#heap.newArray(elementOf(name.slice(1)), this.#link(name, "<clinit>").info, length);
  }

  #newMultiArray(name: string, [length, ...rest]: number[]): JavaObject {
    const array = this.#newArray(name, length!);
    if (rest.length > 0) {
      for (let i = 0; i < length!; i++) this.#heap.setReference(array, i, this.#newMultiArray(name.slice(1), rest));
    }
    return array;
  }

  #moduleOf(name: string): string {
    const element = name.replace(/^\[+L?/, "").replace(/;$/, "");
    const home = this.#homeOf(name.startsWith("[") && !name.endsWith(";") ? "java/lang/Object" : element);
    if (!home) return "unnamed module of loader 'app'";
    const { loader } = home;
    const loaderName = loader && this.#text(this.#field("java/lang/ClassLoader", "name", "Ljava/lang/String;").get(loader) as Reference);
    return `module ${home.name} of loader '${loaderName ?? "bootstrap"}'`;
  }

  #describeModules(a: string, b: string): string {
    const [moduleA, moduleB] = [this.#moduleOf(a), this.#moduleOf(b)];
    return moduleA === moduleB
      ? `${external(a)} and ${external(b)} are in ${moduleA}`
      : `${external(a)} is in ${moduleA}; ${external(b)} is in ${moduleB}`;
  }

  #castMessage(from: string, to: string): string {
    return `class ${external(from)} cannot be cast to class ${external(to)} (${this.#describeModules(from, to)})`;
  }

  /** 呼ばれるまでは、実装がなくてもエラーにしない */
  #bindNative(owner: string, method: Method): JavaFunction {
    const key = `${owner}.${exportName(method)}`;
    const implementation = this.#natives[key];
    if (implementation) {
      return (...args) => {
        const result = implementation(...args);
        return isTask(result) ? this.#heap.defer(new Running(result)) : result;
      };
    }
    return () => {
      throw withFullStack(() => new UnimplementedCall(owner, method.name, `nativeメソッド${key}の実装がない`));
    };
  }
}
