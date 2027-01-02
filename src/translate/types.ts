// すべてのモジュールが共有するWasmGCの型。docs/adr/0004-object-model.mdを参照。

import { arrayType, op, structType, t, type Bytes, type ModuleBuilder } from "../wasm/encoder.ts";

/** オペランドスタックやローカル変数1つの種類。aは参照 */
export type Kind = "i" | "l" | "f" | "d" | "a";

export function kindOf(descriptor: string): Kind {
  switch (descriptor[0]) {
    case "J": return "l";
    case "F": return "f";
    case "D": return "d";
    case "L": case "[": return "a";
    default: return "i";
  }
}

/** 共有する型の番号。どのモジュールでも、最初にdefineSharedTypesで定義する */
export const CLASS = 0;
export const FUNCTIONS = 1;
export const OBJECT = 2;
/** すべてのJavaの配列の親 */
export const ARRAY = 3;

export const nullableObject = t.refNull(OBJECT);
export const nullableClass = t.refNull(CLASS);
export const wasmType: Record<Kind, Bytes> = { i: t.i32, l: t.i64, f: t.f32, d: t.f64, a: nullableObject };

/** クラス情報のフィールド */
export const CLASS_FIELDS = { id: 0, methods: 1 } as const;
/** オブジェクトのヘッダ */
export const HEADER: readonly Bytes[] = [nullableClass, t.i32, t.anyref];
export const HEADER_CLASS = 0;
export const HEADER_HASH = 1;
/** ロック。java.lang.invoke.ResolvedMethodNameだけは、ここに呼び出し先 (TARGET) を入れる */
export const HEADER_LOCK = 2;
export const HEADER_SIZE = HEADER.length;
export const ARRAY_LENGTH = HEADER_SIZE;
export const ARRAY_DATA = HEADER_SIZE + 1;

/** 配列の要素の種類。baloadなどの命令はbyteとbooleanを区別しないので、1つにまとめる */
export type Element = "B" | "S" | "C" | "I" | "J" | "F" | "D" | "L";
export const ELEMENTS: readonly Element[] = ["B", "S", "C", "I", "J", "F", "D", "L"];
/** 型の記述子から、配列の要素の種類を求める */
export const elementOf = (descriptor: string): Element =>
  descriptor[0] === "Z" ? "B" : descriptor[0] === "[" ? "L" : (descriptor[0] as Element);

/** フィールドや配列の中での型。幅の狭い型は詰めて持つ */
export function storageOf(descriptor: string): Bytes {
  switch (descriptor[0]) {
    case "B": case "Z": return t.i8;
    case "S": case "C": return t.i16;
    default: return wasmType[kindOf(descriptor)];
  }
}

const dataType = (element: Element) => ARRAY + 1 + ELEMENTS.indexOf(element);
const objectType = (element: Element) => ARRAY + 1 + ELEMENTS.length + ELEMENTS.indexOf(element);
/** 配列のオブジェクトと、その中の要素の並びの型の番号 */
export const arrayTypes = (element: Element) => ({ object: objectType(element), data: dataType(element) });

/** メソッドハンドルの呼び出し先。docs/adr/0008-method-handles.mdを参照 */
export const TARGET = ARRAY + 1 + 2 * ELEMENTS.length;
/** 関数、仮想メソッドの番号、JavaScriptの側の番号と、最後に呼んだインターフェースのメソッド */
export const TARGET_FIELDS = { method: 0, slot: 1, id: 2, lastClass: 3, lastMethod: 4 } as const;

/** 1つの再帰グループにまとめ、どのモジュールでも同じ型になるようにする */
export function defineSharedTypes(m: ModuleBuilder): void {
  const first = m.typeGroup([
    structType([t.i32, t.refNull(FUNCTIONS)]),
    arrayType(t.funcref),
    structType(HEADER),
    structType([...HEADER, t.i32], OBJECT),
    ...ELEMENTS.map((element) => arrayType(storageOf(element))),
    ...ELEMENTS.map((element) => structType([...HEADER, t.i32, t.refNull(dataType(element))], ARRAY)),
    structType([t.funcref, t.i32, t.i32, nullableClass, t.funcref]),
  ]);
  if (first !== CLASS) throw new Error("共有する型は、最初に定義する");
}

/** 長さと要素の並びを持つ配列を作る。スタックの上のクラス情報を使い、長さはローカル変数から読む */
export const newArray = (element: Element, length: number): number[] => {
  const { object, data } = arrayTypes(element);
  return [
    ...op.i32Const(0), ...op.refNullAny, ...op.localGet(length),
    ...op.localGet(length), ...op.arrayNewDefault(data), ...op.structNew(object),
  ];
};

const loads: Record<string, "S" | "U"> = { B: "S", Z: "U", S: "S", C: "U" };
/** 詰めて持つ型を読むときの符号の扱い。詰めない型ならundefined */
export const signOf = (descriptor: string): "S" | "U" | undefined => loads[descriptor[0]!];
