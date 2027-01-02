// クラスの読み込みと呼び出しの解決。NodeとブラウザのWorkerの両方で動く。

import {
  ACC_ABSTRACT,
  ACC_INTERFACE,
  ACC_NATIVE,
  ACC_PRIVATE,
  ACC_STATIC,
  parseClass,
  type ClassFile,
  type MemberRef,
  type Method,
} from "../classfile/parser.ts";
import { exportName, functionType, translateClass } from "../translate/class.ts";
import { RAISE } from "../translate/method.ts";
import { ModuleBuilder } from "../wasm/encoder.ts";

/** nativeメソッドの実装。キーは "クラス名.メソッド名(引数の型)戻り値の型" */
export type Natives = Record<string, (...args: any[]) => unknown>;

export interface JvmOptions {
  /** 内部形式のクラス名 (java/lang/Object) から、classファイルの中身を返す */
  findClass(name: string): Uint8Array | undefined;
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

/** JavaScriptから見た、変換後のメソッド */
type JavaFunction = (...args: unknown[]) => unknown;

interface LoadedClass {
  file: ClassFile;
  exports: WebAssembly.Exports;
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
};

export class Jvm {
  readonly #options: JvmOptions;
  readonly #classes = new Map<string, LoadedClass>();
  readonly #stackLeft = new WebAssembly.Global({ value: "i32", mutable: true }, STACK_SIZE);

  constructor(options: JvmOptions) {
    this.#options = options;
  }

  /** mainを呼ぶ。捕捉されなかったJavaの例外は、JavaThrowableとして投げる */
  async runMain(mainClass: string): Promise<void> {
    const name = mainClass.replaceAll(".", "/");
    const file = this.#load(name, "main").file;
    // Java 25では、引数のないmainとインスタンスのmainも入口になる。引数のあるほうを優先する
    for (const descriptor of ["([Ljava/lang/String;)V", "()V"]) {
      const found = this.#findMethod(file, "main", descriptor);
      if (!found || found.method.flags & ACC_PRIVATE) continue;
      if (!(found.method.flags & ACC_STATIC)) throw new UnimplementedCall(name, "main", "インスタンスのmain");
      const main = this.#resolveStatic({ className: name, name: "main", descriptor, isInterface: false });
      this.#stackLeft.value = STACK_SIZE;
      // Javaのスレッドは、中断できるようにJSPIのスタックで動かす。
      // 配列はまだないので、引数にはnullではない目印を渡す。
      // 今変換できるのはnullとの比較と受け渡しだけで、配列の中身を使うメソッドは未実装になる
      await jspi.promising(main)(...(descriptor === "()V" ? [] : [{}]));
      return;
    }
    throw new Error(`mainメソッドがない: ${mainClass}`);
  }

  /** callerは、見つからないときのエラーに書くメソッドの名前 */
  #load(name: string, caller: string): LoadedClass {
    const loaded = this.#classes.get(name);
    if (loaded) return loaded;
    const bytes = this.#options.findClass(name);
    if (!bytes) throw new UnimplementedCall(name, caller, `クラス${name}が見つからない`);
    const file = parseClass(bytes);
    if (file.name !== name) throw new Error(`${name}のファイルに別のクラス${file.name}が入っている`);
    const { bytes: wasm, references, unimplemented } = translateClass(file, this.#options);
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(wasm), {
      jvm: {
        raise: (kind: number) => {
          throw EXCEPTIONS[kind]!();
        },
        unimplemented: (index: number) => {
          const { method, reason } = unimplemented[index]!;
          throw new UnimplementedCall(name, method.name, reason);
        },
        resolve: (index: number) => this.#resolveStatic(references[index]!),
        // JavaScriptの%は、Javaのdoubleの%と同じ定義
        remainder: (a: number, b: number) => a % b,
        stackLeft: this.#stackLeft,
      },
    });
    const result = { file, exports };
    this.#classes.set(name, result);
    return result;
  }

  /** 自分のクラスから親へ順に探す */
  #findMethod(file: ClassFile, name: string, descriptor: string): { owner: ClassFile; method: Method } | undefined {
    for (let owner = file; ; ) {
      const method = owner.methods.find((m) => m.name === name && m.descriptor === descriptor);
      if (method) return { owner, method };
      if (owner.superName === null || owner.superName === "java/lang/Object") return undefined;
      owner = this.#load(owner.superName, name).file;
    }
  }

  #resolveStatic(target: MemberRef): JavaFunction {
    const fail = (reason: string) => new UnimplementedCall(target.className, target.name, reason);
    const found = this.#findMethod(this.#load(target.className, target.name).file, target.name, target.descriptor);
    if (!found) throw fail(`メソッド${exportName(target)}が見つからない`);
    const { owner, method } = found;
    if (!(method.flags & ACC_STATIC)) throw fail("staticではないメソッドをstaticとして呼び出した");
    this.#requireNoInitializer(owner);
    if (method.flags & ACC_NATIVE) return this.#bindNative(owner, method);
    return this.#classes.get(owner.name)!.exports[exportName(method)] as JavaFunction;
  }

  /** クラスの初期化はまだできない。飛ばして進むと結果が変わるので、必要なら失敗させる */
  #requireNoInitializer(file: ClassFile): void {
    const requireNone = ({ name, methods }: ClassFile) => {
      if (methods.some((m) => m.name === "<clinit>")) throw new UnimplementedCall(name, "<clinit>", "クラスの初期化");
    };
    requireNone(file);
    // インターフェースの初期化では、親は初期化されない (JVM仕様 5.5)
    if (file.flags & ACC_INTERFACE) return;
    const pending = [file];
    const seen = new Set<string>();
    for (let owner; (owner = pending.pop()); ) {
      const parents = owner.superName === null ? owner.interfaces : [owner.superName, ...owner.interfaces];
      for (const name of parents) {
        if (name === "java/lang/Object" || seen.has(name)) continue;
        seen.add(name);
        const parent = this.#load(name, "<clinit>").file;
        pending.push(parent);
        // 親のインターフェースは、defaultメソッドのように中身のあるインスタンスメソッドを持つときだけ初期化される
        const isInitialized =
          !(parent.flags & ACC_INTERFACE) || parent.methods.some((m) => !(m.flags & (ACC_ABSTRACT | ACC_STATIC)));
        if (isInitialized) requireNone(parent);
      }
    }
  }

  /** JavaScriptの関数を、ほかのメソッドと同じようにWasmの中から呼べる関数にする */
  #bindNative(owner: ClassFile, method: Method): JavaFunction {
    const key = `${owner.name}.${exportName(method)}`;
    const implementation = this.#options.natives?.[key];
    if (!implementation) throw new UnimplementedCall(owner.name, method.name, `nativeメソッド${key}の実装がない`);
    const m = new ModuleBuilder();
    m.exportFunc("native", m.importFunc("jvm", "native", functionType(m, method.descriptor)));
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(m.build()), { jvm: { native: implementation } });
    return exports.native as JavaFunction;
  }
}
