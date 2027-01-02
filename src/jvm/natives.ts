// java.baseのnativeメソッドの実装。まだないものは、呼ばれたときに「未実装」で落ちる。

import { elementOf } from "../translate/types.ts";
import type { JavaObject } from "./heap.ts";
import type { Reference, Task } from "./tasks.ts";

/**
 * nativeメソッドの実装。キーは "クラス名.メソッド名(引数の型)戻り値の型"。
 * インスタンスメソッドは、最初の引数にthisを受け取る。Javaのメソッドを呼ぶなら、タスクを返す
 */
export type Natives = Record<string, (...args: any[]) => unknown>;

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
  isSubclass(from: string, to: string): boolean;
  arrayLength(array: JavaObject): number;
  newArray(name: string, length: number): JavaObject;
  copyArray(from: JavaObject, fromIndex: number, to: JavaObject, toIndex: number, count: number): void;
  arrayItem(array: JavaObject, index: number): Reference;
  setField(object: JavaObject, className: string, name: string, descriptor: string, value: unknown): void;
  /** 例外オブジェクトに、今のスタックトレースを覚えさせる */
  fillInStackTrace(throwable: JavaObject): void;
  describeNull(throwable: JavaObject): string | undefined;
}

const external = (name: string) => name.replaceAll("/", ".");
/** 配列の名前から、要素の型の記述子を求める */
const componentOf = (array: string) => array.slice(1);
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
    "java/lang/Object.getClass()Ljava/lang/Class;": (object: JavaObject) => vm.mirrorOf(vm.classNameOf(object)),
    "java/lang/Class.registerNatives()V": () => {},
    "java/lang/System.registerNatives()V": () => {},
    // javaコマンドは、-eaを付けなければassertを調べない
    "java/lang/Class.desiredAssertionStatus0(Ljava/lang/Class;)Z": () => 0,
    "java/lang/Class.initClassName()Ljava/lang/String;": function* (mirror: JavaObject): Task<JavaObject> {
      const name = yield* vm.newString(external(vm.mirroredName(mirror)));
      vm.setField(mirror, "java/lang/Class", "name", "Ljava/lang/String;", name);
      return name;
    },
    "java/lang/Class.getPrimitiveClass(Ljava/lang/String;)Ljava/lang/Class;": (name: JavaObject) => vm.primitiveMirror(vm.text(name)!),
    "java/lang/System.arraycopy(Ljava/lang/Object;ILjava/lang/Object;II)V": arrayCopy,
    "java/lang/reflect/Array.newArray(Ljava/lang/Class;I)Ljava/lang/Object;": (component: Reference, length: number) => {
      if (component === null) return vm.throwNew("java/lang/NullPointerException", null);
      if (length < 0) return vm.throwNew("java/lang/NegativeArraySizeException", String(length));
      const name = vm.mirroredName(component);
      const primitive = Object.keys(PRIMITIVES).find((key) => PRIMITIVES[key] === name);
      return vm.newArray(primitive ? `[${primitive}` : name.startsWith("[") ? `[${name}` : `[L${name};`, length);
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
