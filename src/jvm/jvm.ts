// クラスの読み込みと呼び出しの解決。NodeとブラウザのWorkerの両方で動く。

import {
  ACC_ABSTRACT,
  ACC_INTERFACE,
  ACC_PRIVATE,
  ACC_PROTECTED,
  ACC_PUBLIC,
  ACC_STATIC,
  parseClass,
  type ClassFile,
  type MemberRef,
  type Method,
} from "../classfile/parser.ts";
import { exportName, INITIALIZE, STATICS, translateClass, type ImportName } from "../translate/class.ts";
import { RAISE, UnimplementedError } from "../translate/method.ts";
import { elementOf } from "../translate/types.ts";
import { createHeap, type ClassInfo, type JavaFunction, type JavaObject } from "./heap.ts";

/** nativeメソッドの実装。キーは "クラス名.メソッド名(引数の型)戻り値の型" */
export type Natives = Record<string, (...args: any[]) => unknown>;

export interface JvmOptions {
  /** 内部形式のクラス名 (java/lang/Object) から、classファイルの中身を返す */
  findClass(name: string): Uint8Array | undefined;
  /** java.baseのクラスを、findClassより先に探す */
  findBaseClass?(name: string): Uint8Array | undefined;
  natives?: Natives;
  /** 制御フローを常に振り分け方式で変換する。変換の確認用 */
  alwaysDispatch?: boolean;
}

/** Javaのプログラムが投げた例外 */
export class JavaThrowable extends Error {
  readonly className: string;
  readonly javaMessage: string | null;

  constructor(className: string, javaMessage: string | null) {
    super(javaMessage === null ? className : `${className}: ${javaMessage}`);
    this.className = className;
    this.javaMessage = javaMessage;
  }
}

/** まだ実装していない機能が呼ばれた */
export class UnimplementedCall extends Error {
  readonly method: string;

  constructor(className: string, methodName: string, reason: string) {
    const method = `${className.replaceAll("/", ".")}.${methodName}`;
    super(`未実装: ${method}: ${reason}`);
    this.method = method;
  }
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
  info: ClassInfo;
  /** 仮想メソッドの番号と中身。名前が同じでも上書きしないメソッドは、別の番号になる */
  slots: Map<string, number>;
  methods: Declared[];
  state: "linked" | "initializing" | "initialized";
  /** 自分と、すべての親のクラスとインターフェースの名前 */
  ancestors: Set<string>;
}

/**
 * Javaのメソッドが使えるスタックの大きさ (見積もりのバイト数)。
 * Wasm自身のスタックが尽きるより先に、StackOverflowErrorにできる値にする。
 * 決め方はdocs/adr/0003-stack-limit.mdを参照
 */
const STACK_SIZE = 1_000_000;

// TypeScriptの標準の型定義にJSPIがないため、使う分だけ宣言する
const jspi = WebAssembly as unknown as { promising(f: JavaFunction): (...args: unknown[]) => Promise<unknown> };

const EXCEPTIONS: Record<number, () => JavaThrowable> = {
  [RAISE.arithmetic]: () => new JavaThrowable("java.lang.ArithmeticException", "/ by zero"),
  [RAISE.stackOverflow]: () => new JavaThrowable("java.lang.StackOverflowError", null),
  // 本物は、何がnullだったかを説明するメッセージを付ける。フェーズ2のタスク3で作る
  [RAISE.nullPointer]: () => new JavaThrowable("java.lang.NullPointerException", null),
};

const isStatic = (method: Method) => (method.flags & ACC_STATIC) !== 0;
const isInterface = (loaded: LoadedClass) => (loaded.file!.flags & ACC_INTERFACE) !== 0;
const externalName = (name: string) => name.replaceAll("/", ".");
const packageOf = (name: string) => name.slice(0, name.lastIndexOf("/") + 1);
/** 配列の名前から、要素のクラスの名前を求める。要素が数値ならundefined */
const componentOf = (array: string) =>
  array[1] === "L" ? array.slice(2, -1) : array[1] === "[" ? array.slice(1) : undefined;

export class Jvm {
  readonly #options: JvmOptions;
  readonly #heap = createHeap();
  readonly #files = new Map<string, { file: ClassFile; isBase: boolean }>();
  readonly #classes = new Map<string, LoadedClass>();
  readonly #classesById: LoadedClass[] = [];
  readonly #stackLeft = new WebAssembly.Global({ value: "i32", mutable: true }, STACK_SIZE);
  /** 作っている途中の多次元配列の長さ */
  #dimensions: number[] = [];

  constructor(options: JvmOptions) {
    this.#options = options;
  }

  /** mainを呼ぶ。捕捉されなかったJavaの例外は、JavaThrowableとして投げる */
  async runMain(mainClass: string, args: string[] = []): Promise<void> {
    const name = mainClass.replaceAll(".", "/");
    const loaded = this.#link(name, "main");
    // Java 25では、引数のないmainとインスタンスのmainも入口になる。引数のあるほうを優先する
    for (const descriptor of ["([Ljava/lang/String;)V", "()V"]) {
      const found = this.#findMethod(loaded, "main", descriptor);
      if (!found || found.method.flags & ACC_PRIVATE) continue;
      if (!isStatic(found.method)) throw new UnimplementedCall(name, "main", "インスタンスのmain");
      if (args.length > 0) throw new UnimplementedCall(name, "main", "引数の文字列");
      this.#stackLeft.value = STACK_SIZE;
      // Javaのスレッドは、中断できるようにJSPIのスタックで動かす
      await jspi.promising(loaded.exports[INITIALIZE] as JavaFunction)();
      await jspi.promising(this.#functionOf(found)!)(...(descriptor === "()V" ? [] : [this.#newArray("[Ljava/lang/String;", 0)]));
      return;
    }
    throw new Error(`mainメソッドがない: ${mainClass}`);
  }

  /** classファイルを読むだけで、変換はしない */
  #parse(name: string): ClassFile | undefined {
    const known = this.#files.get(name);
    if (known) return known.file;
    const base = this.#options.findBaseClass?.(name);
    const bytes = base ?? this.#options.findClass(name);
    if (!bytes) return undefined;
    const file = parseClass(bytes);
    if (file.name !== name) throw new Error(`${name}のファイルに別のクラス${file.name}が入っている`);
    this.#files.set(name, { file, isBase: base !== undefined });
    return file;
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

    const translated = translateClass(
      file,
      (each) => {
        const found = this.#parse(each);
        if (!found) throw new UnimplementedError(`クラス${each}が見つからない`);
        return found;
      },
      this.#options,
    );
    const id = this.#classesById.length;
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(translated.bytes), {
      jvm: { ...this.#imports(id, name, translated), stackLeft: this.#stackLeft },
      native: Object.fromEntries(translated.natives.map((method, i) => [String(i), this.#bindNative(name, method)])),
    });
    const ancestors = new Set([name, ...[parent, ...interfaces].flatMap((each) => [...(each?.ancestors ?? [])])]);
    const loaded: LoadedClass = {
      id, name, file, parent, interfaces, exports, ancestors,
      info: null!, slots: new Map(parent?.slots), methods: [...(parent?.methods ?? [])], state: "linked",
    };
    if (!isInterface(loaded)) this.#fillMethods(loaded);
    return this.#register(loaded);
  }

  /** 配列のクラス。メソッドはjava.lang.Objectのものだけを持つ */
  #linkArray(name: string): LoadedClass {
    const parent = this.#link("java/lang/Object", "<clinit>");
    return this.#register({
      id: this.#classesById.length, name, parent, interfaces: [], exports: {}, state: "initialized",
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

  #resolve(target: MemberRef): Declared {
    const found = this.#findMethod(this.#link(target.className, target.name), target.name, target.descriptor);
    if (!found) throw new UnimplementedCall(target.className, target.name, `メソッド${exportName(target)}が見つからない`);
    return found;
  }

  #imports(
    id: number,
    name: string,
    { references, classNames, unimplemented }: ReturnType<typeof translateClass>,
  ): Record<ImportName, JavaFunction> {
    const classAt = (index: number) => this.#link(classNames[index]!, "<clinit>");
    const self = () => this.#classesById[id]!;
    let parents: LoadedClass[] = [];
    const raise = (className: string, message: string | null) => {
      throw this.#checkRaise(new JavaThrowable(`java.lang.${className}`, message));
    };
    return {
      raise: (kind: number) => {
        throw this.#checkRaise(EXCEPTIONS[kind]!());
      },
      raiseIndex: (index: number, length: number) =>
        raise("ArrayIndexOutOfBoundsException", `Index ${index} out of bounds for length ${length}`),
      raiseNegativeSize: (size: number) => raise("NegativeArraySizeException", String(size)),
      raiseCast: (from: number, to: number) =>
        raise("ClassCastException", this.#castMessage(this.#classesById[from]!.name, classNames[to]!)),
      raiseStore: (value: number) => raise("ArrayStoreException", externalName(this.#classesById[value]!.name)),
      unimplemented: (index: number) => {
        const { method, reason } = unimplemented[index]!;
        throw new UnimplementedCall(name, method.name, reason);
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
        const { owner, method } = this.#resolve(target);
        const key = method.flags & ACC_PRIVATE ? `${owner.name}.${exportName(method)}` : exportName(method);
        return this.#link(target.className, target.name).slots.get(key)!;
      },
      lookup: (index: number, classId: number) => {
        const target = references[index]!;
        const resolved = this.#resolve(target);
        const loaded = this.#classesById[classId]!;
        const slot = loaded.slots.get(exportName(target));
        const selected = resolved.method.flags & ACC_PRIVATE || slot === undefined ? resolved : loaded.methods[slot]!;
        const method = this.#functionOf(selected);
        if (!method) throw new UnimplementedCall(loaded.name, target.name, "中身のないメソッドの呼び出し");
        return method;
      },
      classOf: (index: number) => classAt(index).info,
      initializerOf: (index: number) => classAt(index).exports[INITIALIZE],
      isInitialized: (index: number) => Number(classAt(index).state === "initialized"),
      staticsOf: (index: number) => (classAt(index).exports[STATICS] as JavaFunction)(),
      beginInitialization: () => {
        const loaded = self();
        if (loaded.state !== "linked") return 0;
        loaded.state = "initializing";
        parents = this.#parentsToInitialize(loaded);
        return 1;
      },
      parentInitializer: (index: number) => parents[index]?.exports[INITIALIZE] ?? null,
      endInitialization: () => void (self().state = "initialized"),
      isSubclass: (from: number, to: number) => Number(this.#isSubclass(this.#classesById[from]!.name, classNames[to]!)),
      canStore: (value: number, array: number) => {
        const component = componentOf(this.#classesById[array]!.name)!;
        return Number(this.#isSubclass(this.#classesById[value]!.name, component));
      },
      cloneArray: (array: JavaObject) => {
        const { name: arrayName } = this.#classesById[this.#heap.classId(array)]!;
        return this.#heap.cloneArray(elementOf(arrayName.slice(1)), array);
      },
      pushDimension: (length: number) => void this.#dimensions.push(length),
      newMultiArray: (index: number) => {
        const dimensions = this.#dimensions;
        this.#dimensions = [];
        const negative = dimensions.find((length) => length < 0);
        if (negative !== undefined) raise("NegativeArraySizeException", String(negative));
        return this.#newMultiArray(classNames[index]!, dimensions);
      },
    };
  }

  /** 初期化の途中の例外は、本物ではExceptionInInitializerErrorになる。まだ作れないので、違う例外のまま進めずに止める */
  #checkRaise(throwable: JavaThrowable): Error {
    const initializing = this.#classesById.findLast(({ state }) => state === "initializing");
    return initializing ? new UnimplementedCall(initializing.name, "<clinit>", `初期化中の例外 (${throwable.message})`) : throwable;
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

  #castMessage(from: string, to: string): string {
    const moduleOf = (name: string) => {
      const element = name.replace(/^\[+L?/, "").replace(/;$/, "");
      const isBase = (name.startsWith("[") && !name.endsWith(";")) || this.#files.get(element)?.isBase;
      return isBase ? "module java.base of loader 'bootstrap'" : "unnamed module of loader 'app'";
    };
    const [a, b] = [externalName(from), externalName(to)];
    const [moduleA, moduleB] = [moduleOf(from), moduleOf(to)];
    const where =
      moduleA === moduleB ? `${a} and ${b} are in ${moduleA}` : `${a} is in ${moduleA}; ${b} is in ${moduleB}`;
    return `class ${a} cannot be cast to class ${b} (${where})`;
  }

  /** 呼ばれるまでは、実装がなくてもエラーにしない */
  #bindNative(owner: string, method: Method): JavaFunction {
    const key = `${owner}.${exportName(method)}`;
    const implementation = this.#options.natives?.[key];
    if (implementation) return implementation;
    return () => {
      throw new UnimplementedCall(owner, method.name, `nativeメソッド${key}の実装がない`);
    };
  }
}
