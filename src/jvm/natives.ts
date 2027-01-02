// java.baseのnativeメソッドの実装。まだないものは、呼ばれたときに「未実装」で落ちる。

import type { ClassFile, Field, Method } from "../classfile/parser.ts";
import { INLINE_NATIVES, INTRINSICS } from "../translate/class.ts";
import { elementOf, type Kind } from "../translate/types.ts";
import type { JavaFunction, JavaObject } from "./heap.ts";
import { invokeNatives } from "./invoke.ts";
import { loaderNatives } from "./loaders.ts";
import { methodHandleNatives } from "./method-handles.ts";
import { reflectionNatives } from "./reflection.ts";
import { systemNatives } from "./system-natives.ts";
import type { Reference, Task } from "./tasks.ts";
import { libraryNatives } from "./libraries.ts";
import type { JdkImage } from "./memory.ts";
import { unsafeNatives } from "./unsafe.ts";

/**
 * nativeメソッドの実装。キーは "クラス名.メソッド名(引数の型)戻り値の型"。
 * インスタンスメソッドは、最初の引数にthisを受け取る。Javaのメソッドを呼ぶなら、タスクを返す
 */
export type Natives = Record<string, (...args: any[]) => unknown>;

/** 1つのフィールドの読み書き。staticフィールドなら、objectは使わない */
export interface FieldAccessor {
  descriptor: string;
  get(object: Reference): unknown;
  set(object: Reference, value: unknown): void;
}

export interface StackFrame {
  className: string;
  methodName: string;
  fileName?: string;
  /** 分からなければundefined */
  line?: number | "native";
}

/** nativeメソッドから使うJVMの機能 */
export interface NativeAccess {
  /** 文字列の中身。nullならnull */
  text(string: Reference): string | null;
  newString(text: string): Task<JavaObject>;
  throwNew(className: string, message: string | null): Task<never>;
  /** オブジェクトのクラスの名前 (内部形式) */
  classNameOf(object: JavaObject): string;
  /** java.lang.Classのオブジェクトと、クラスの名前の変換 */
  mirrorOf(className: string): JavaObject;
  /** intなどの型を表すjava.lang.Classのオブジェクト */
  primitiveMirror(name: string): JavaObject;
  mirroredName(mirror: JavaObject): string;
  /** 型の記述子とClassのオブジェクトの変換 */
  typeMirror(descriptor: string): JavaObject;
  descriptorOf(mirror: JavaObject): string;
  isSubclass(from: string, to: string): boolean;
  arrayLength(array: JavaObject): number;
  newArray(name: string, length: number): JavaObject;
  copyArray(from: JavaObject, fromIndex: number, to: JavaObject, toIndex: number, count: number): void;
  arrayItem(array: JavaObject, index: number): Reference;
  setField(object: JavaObject, className: string, name: string, descriptor: string, value: unknown): void;
  setStatic(className: string, name: string, descriptor: string, value: unknown): void;
  getField(object: JavaObject, className: string, name: string, descriptor: string): unknown;
  /** 親のクラスとインターフェースも探す */
  findField(className: string, name: string, descriptor: string): { owner: ClassFile; field: Field } | undefined;
  findMethod(className: string, name: string, descriptor: string): { owner: ClassFile; method: Method } | undefined;
  /** ResolvedMethodNameに呼び出し先を入れる。virtualClassを渡すと、そのクラスの仮想メソッドとして呼ぶ */
  setTarget(resolved: JavaObject, owner: string, method: Method, virtualClass?: string): void;
  targetMethod(resolved: JavaObject): JavaFunction | null;
  /** 隠しクラスを読み込み、名前を返す。hostはLookupのクラス */
  defineHiddenClass(bytes: Uint8Array, host: string, isNestmate: boolean): string;
  /** ふつうのクラスを読み込み、名前を返す。loaderは、ブートストラップを表すnullか、アプリのクラスローダー */
  defineClass(bytes: Uint8Array, loader: Reference): Task<string>;
  /** 2つのクラスのモジュールとクラスローダーの説明。例外のメッセージに使う */
  describeModules(a: string, b: string): string;
  /** 宣言したクラスと、そのクラスのフィールドから、読み書きの方法を求める */
  accessField(className: string, field: Field): FieldAccessor;
  element(array: JavaObject, index: number): unknown;
  setElement(array: JavaObject, index: number, value: unknown): void;
  /** 同じ中身の文字列として、最初に登録されたものを返す。まだなければstringを登録する */
  intern(text: string, string?: JavaObject): JavaObject;
  /** 同じオブジェクトにはいつも同じ値を返す */
  identityHash(object: JavaObject): number;
  cloneObject(object: JavaObject): JavaObject;
  initialize(className: string): Task<void>;
  /** オブジェクトのメソッドを呼ぶ。上書きされていれば、上書きしたほうが動く */
  invoke(object: JavaObject, name: string, descriptor: string, ...args: JavaObject[]): Task<Reference>;
  /** staticメソッドを呼ぶ。クラスの初期化もする */
  invokeStatic(className: string, name: string, descriptor: string, ...args: (Reference | number)[]): Task<Reference>;
  /** コンストラクタを呼んでオブジェクトを作る */
  construct(className: string, descriptor: string, ...args: Reference[]): Task<JavaObject>;
  /** 引数の型の並びを問わずに、メソッドを呼ぶ。kindsはthisを含み、戻り値がなければresultはundefined */
  invokeAny(method: JavaFunction, kinds: readonly Kind[], result: Kind | undefined, args: readonly unknown[]): Task<unknown>;
  /** receiverを渡せば、上書きしたメソッドを選ぶ */
  selectMethod(className: string, method: Method, receiver: Reference): JavaFunction;
  isInitialized(className: string): boolean;
  /** 配列とintなどの型ならundefined */
  classFile(className: string): ClassFile | undefined;
  /** クラスがあれば、読み込む */
  hasClass(className: string): boolean;
  /** コンストラクタを呼ばずに、フィールドが初期値のオブジェクトを作る */
  allocate(className: string): JavaObject;
  /** 動いているメソッドのクラス。0番目が一番内側 */
  callers(): string[];
  currentThread(): JavaObject;
  /** java.baseの起動が終わったか */
  isBooted(): boolean;
  /** モジュールができたことを伝える。パッケージの名前は "java/util" の形 */
  defineModule(name: string, module: JavaObject, loader: Reference, packages: string[]): void;
  /** 名前のあるモジュールのパッケージに入るクラスか */
  isInModule(className: string): boolean;
  /** アプリのクラスのクラスローダー。起動が終わるまではnull */
  appLoader(): Reference;
  /** モジュールを定義したときに渡された版 */
  readonly moduleVersions: Map<JavaObject, Reference>;
  /** クラスを定義したクラスローダー。ブートストラップならnull */
  loaderOf(className: string): Reference;
  /** クラスパスにファイルかディレクトリがあるか。分からなければundefined */
  hasClassPathEntry(path: string): boolean | undefined;
  properties: Readonly<Record<string, string>>;
  /** JDKのクラスと資源をまとめたファイル */
  jdkImage: JdkImage | undefined;
  write(descriptor: number, bytes: Uint8Array): void;
  /** まだ対応していない使い方を、メソッド名つきのエラーにする */
  unimplemented(className: string, method: string, reason: string): never;
  /** 例外オブジェクトに、今のスタックトレースを覚えさせる */
  fillInStackTrace(throwable: JavaObject): void;
  /** fillInStackTraceが覚えたスタックトレース。引数はThrowable.backtrace */
  framesOf(backtrace: JavaObject): StackFrame[];
  describeNull(throwable: JavaObject): string | undefined;
}

/** 隠しクラスの番号の前の区切りは、JVMの中では "."、Javaからは "/" に見える */
export const external = (name: string) => name.replace(/[/.]/g, (separator) => (separator === "/" ? "." : "/"));
/** 配列の名前から、要素の型の記述子を求める */
export const componentOf = (array: string) => array.slice(1);
/** 記述子から、数値とbooleanの型の名前への対応 */
export const PRIMITIVES: Record<string, string> = {
  B: "byte", C: "char", D: "double", F: "float", I: "int", J: "long", S: "short", Z: "boolean",
};

export function baseNatives(vm: NativeAccess): Natives {
  /** 本物のarraycopyのメッセージの形。参照の配列は、要素の型を書かない */
  const arrayKind = (name: string) => PRIMITIVES[componentOf(name)] ?? "object array";

  function arrayCopy(from: Reference, fromIndex: number, to: Reference, toIndex: number, count: number): Task<void> | void {
    if (from === null || to === null) return vm.throwNew("java/lang/NullPointerException", null);
    const [source, target] = [vm.classNameOf(from), vm.classNameOf(to)];
    const storeError = (message: string) => vm.throwNew("java/lang/ArrayStoreException", `arraycopy: ${message}`);
    if (!source.startsWith("[")) return storeError(`source type ${external(source)} is not an array`);
    if (!target.startsWith("[")) return storeError(`destination type ${external(target)} is not an array`);
    const [sourceKind, targetKind] = [arrayKind(source), arrayKind(target)];
    if (sourceKind !== targetKind) {
      return storeError(`type mismatch: can not copy ${sourceKind}[] into ${targetKind}[]`);
    }
    const indexError = (message: string) =>
      vm.throwNew("java/lang/ArrayIndexOutOfBoundsException", `arraycopy: ${message}`);
    const [sourceLength, targetLength] = [vm.arrayLength(from), vm.arrayLength(to)];
    if (fromIndex < 0) return indexError(`source index ${fromIndex} out of bounds for ${sourceKind}[${sourceLength}]`);
    if (toIndex < 0) return indexError(`destination index ${toIndex} out of bounds for ${targetKind}[${targetLength}]`);
    if (count < 0) return indexError(`length ${count} is negative`);
    if (fromIndex + count > sourceLength) {
      return indexError(`last source index ${fromIndex + count} out of bounds for ${sourceKind}[${sourceLength}]`);
    }
    if (toIndex + count > targetLength) {
      return indexError(`last destination index ${toIndex + count} out of bounds for ${targetKind}[${targetLength}]`);
    }
    if (elementOf(componentOf(source)) !== "L" || vm.isSubclass(source, target)) {
      return vm.copyArray(from, fromIndex, to, toIndex, count);
    }
    // 入れられない要素があれば、その手前までをコピーしてから例外にする
    const element = componentOf(target).replace(/^L(.*);$/, "$1");
    for (let i = 0; i < count; i++) {
      const value = vm.arrayItem(from, fromIndex + i);
      if (value === null || vm.isSubclass(vm.classNameOf(value), element)) continue;
      vm.copyArray(from, fromIndex, to, toIndex, i);
      const types = [source, target].map((name) => external(componentOf(name).replace(/^L(.*);$/, "$1")));
      return storeError(
        `element type mismatch: can not cast one of the elements of ${types[0]}[] to the type of the destination array, ${types[1]}`,
      );
    }
    vm.copyArray(from, fromIndex, to, toIndex, count);
  }

  return {
    ...unsafeNatives(vm),
    ...libraryNatives(vm),
    ...systemNatives(vm),
    ...reflectionNatives(vm),
    ...loaderNatives(vm),
    ...methodHandleNatives(vm),
    ...invokeNatives(vm),
    "java/lang/Object.getClass()Ljava/lang/Class;": (object: JavaObject) => vm.mirrorOf(vm.classNameOf(object)),
    "java/lang/Object.hashCode()I": (object: JavaObject) => vm.identityHash(object),
    "java/lang/Object.clone()Ljava/lang/Object;": (object: JavaObject) => {
      const name = vm.classNameOf(object);
      if (!vm.isSubclass(name, "java/lang/Cloneable")) return vm.throwNew("java/lang/CloneNotSupportedException", external(name));
      return vm.cloneObject(object);
    },
    "java/lang/String.intern()Ljava/lang/String;": (string: JavaObject) => vm.intern(vm.text(string)!, string),
    "java/lang/System.registerNatives()V": () => {},
    "java/lang/System.arraycopy(Ljava/lang/Object;ILjava/lang/Object;II)V": arrayCopy,
    "java/lang/reflect/Array.newArray(Ljava/lang/Class;I)Ljava/lang/Object;": (component: Reference, length: number) => {
      if (component === null) return vm.throwNew("java/lang/NullPointerException", null);
      if (length < 0) return vm.throwNew("java/lang/NegativeArraySizeException", String(length));
      const name = vm.mirroredName(component);
      const primitive = Object.keys(PRIMITIVES).find((key) => PRIMITIVES[key] === name);
      return vm.newArray(primitive ? `[${primitive}` : name.startsWith("[") ? `[${name}` : `[L${name};`, length);
    },
    "java/lang/StackTraceElement.initStackTraceElements([Ljava/lang/StackTraceElement;Ljava/lang/Object;I)V": function* (
      elements: JavaObject, backtrace: JavaObject, depth: number,
    ): Task<void> {
      const ELEMENT = "java/lang/StackTraceElement";
      const STRING = "Ljava/lang/String;";
      for (const [i, frame] of vm.framesOf(backtrace).slice(0, depth).entries()) {
        const element = vm.arrayItem(elements, i)!;
        const set = (name: string, descriptor: string, value: unknown) => vm.setField(element, ELEMENT, name, descriptor, value);
        const mirror = vm.mirrorOf(frame.className);
        const module = vm.getField(mirror, "java/lang/Class", "module", "Ljava/lang/Module;") as JavaObject;
        const loader = vm.getField(mirror, "java/lang/Class", "classLoader", "Ljava/lang/ClassLoader;") as Reference;
        set("declaringClassObject", "Ljava/lang/Class;", mirror);
        set("declaringClass", STRING, vm.intern(external(frame.className)));
        set("methodName", STRING, vm.intern(frame.methodName));
        if (frame.fileName !== undefined) set("fileName", STRING, vm.intern(frame.fileName));
        // 負の数は、本物が決めている「nativeメソッド」と「分からない」の印
        set("lineNumber", "I", frame.line === "native" ? -2 : (frame.line ?? -1));
        if (loader) set("classLoaderName", STRING, vm.getField(loader, "java/lang/ClassLoader", "name", STRING));
        set("moduleName", STRING, vm.getField(module, "java/lang/Module", "name", STRING));
        set("moduleVersion", STRING, vm.moduleVersions.get(module) ?? null);
      }
    },
    "java/lang/Throwable.fillInStackTrace(I)Ljava/lang/Throwable;": (throwable: JavaObject) => {
      vm.fillInStackTrace(throwable);
      return throwable;
    },
    "java/lang/NullPointerException.getExtendedNPEMessage()Ljava/lang/String;": function* (throwable: JavaObject): Task<Reference> {
      const message = vm.describeNull(throwable);
      return message === undefined ? null : yield* vm.newString(message);
    },
  };
}

/** 実装はあるが、使い方によっては「未実装」で落ちたり、本物と違ったりするもの */
export const PARTIAL_NATIVES: Record<string, string> = {
  "java/lang/ClassLoader.defineClass1(Ljava/lang/ClassLoader;Ljava/lang/String;[BIILjava/security/ProtectionDomain;Ljava/lang/String;)Ljava/lang/Class;":
    "利用者のクラスローダーには定義できない",
  "java/lang/Object.notify()V": "ロックを持たずに呼んでも、例外にならない",
  "java/lang/Object.notifyAll()V": "ロックを持たずに呼んでも、例外にならない",
  "java/lang/Thread.start0()V": "起動中にjava.baseが作るスレッドだけ。動かさずに止めておく",
};

/** 実装済みのnativeメソッドのキー */
export const implementedNatives = (): Set<string> =>
  new Set([...Object.keys(baseNatives({} as NativeAccess)), ...Object.keys(INTRINSICS), ...INLINE_NATIVES]);
