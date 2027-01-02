// WasmGCのオブジェクトを、JavaScriptから作ったり調べたりする関数。中身はWasmで書く。

import { ModuleBuilder, op, t, type Bytes } from "../wasm/encoder.ts";
import {
  ARRAY,
  ARRAY_DATA,
  ARRAY_LENGTH,
  arrayTypes,
  CLASS,
  CLASS_FIELDS,
  defineSharedTypes,
  ELEMENTS,
  FUNCTIONS,
  HEADER_CLASS,
  newArray,
  nullableClass,
  nullableObject,
  OBJECT,
  type Element,
} from "../translate/types.ts";

/** Javaのオブジェクト。JavaScriptからは中身が見えない */
export type JavaObject = { readonly __java: unique symbol };
/** Wasmの中でのクラス情報 */
export type ClassInfo = { readonly __class: unique symbol };
/** JavaScriptから見た、変換後のメソッド */
export type JavaFunction = (...args: any[]) => unknown;

export interface Heap {
  newClass(id: number, methods: number): ClassInfo;
  setMethod(info: ClassInfo, slot: number, method: JavaFunction): void;
  classId(object: JavaObject): number;
  arrayLength(array: JavaObject): number;
  setReference(array: JavaObject, index: number, value: JavaObject | null): void;
  newArray(element: Element, info: ClassInfo, length: number): JavaObject;
  cloneArray(element: Element, array: JavaObject): JavaObject;
}

export function createHeap(): Heap {
  const m = new ModuleBuilder();
  defineSharedTypes(m);
  const define = (name: string, params: Bytes[], results: Bytes[], body: number[], locals: Bytes[] = []) =>
    m.exportFunc(name, m.define(m.func(params, results), locals, body));

  define("newClass", [t.i32, t.i32], [nullableClass], [
    ...op.localGet(0), ...op.localGet(1), ...op.arrayNewDefault(FUNCTIONS), ...op.structNew(CLASS),
  ]);
  define("setMethod", [nullableClass, t.i32, t.funcref], [], [
    ...op.localGet(0), ...op.structGet(CLASS, CLASS_FIELDS.methods), ...op.localGet(1), ...op.localGet(2), ...op.arraySet(FUNCTIONS),
  ]);
  define("classId", [nullableObject], [t.i32], [
    ...op.localGet(0), ...op.structGet(OBJECT, HEADER_CLASS), ...op.structGet(CLASS, CLASS_FIELDS.id),
  ]);
  const length = [...op.localGet(0), ...op.refCast(ARRAY), ...op.structGet(ARRAY, ARRAY_LENGTH)];
  define("arrayLength", [nullableObject], [t.i32], length);
  const references = arrayTypes("L");
  define("setReference", [nullableObject, t.i32, nullableObject], [], [
    ...op.localGet(0), ...op.refCast(references.object), ...op.structGet(references.object, ARRAY_DATA),
    ...op.localGet(1), ...op.localGet(2), ...op.arraySet(references.data),
  ]);
  for (const element of ELEMENTS) {
    define(`new ${element}`, [nullableClass, t.i32], [nullableObject], [...op.localGet(0), ...newArray(element, 1)]);
    const { object, data } = arrayTypes(element);
    const elementsOf = (local: number) => [...op.localGet(local), ...op.refCast(object), ...op.structGet(object, ARRAY_DATA)];
    define(
      `clone ${element}`, [nullableObject], [nullableObject],
      [
        ...length, ...op.localSet(1),
        ...op.localGet(0), ...op.structGet(OBJECT, HEADER_CLASS), ...newArray(element, 1), ...op.localSet(2),
        ...elementsOf(2), ...op.i32Const(0), ...elementsOf(0), ...op.i32Const(0), ...op.localGet(1), ...op.arrayCopy(data, data),
        ...op.localGet(2),
      ],
      [t.i32, nullableObject],
    );
  }
  const e = new WebAssembly.Instance(new WebAssembly.Module(m.build())).exports as Record<string, JavaFunction>;
  return {
    ...(e as unknown as Pick<Heap, "newClass" | "setMethod" | "classId" | "arrayLength" | "setReference">),
    newArray: (element, info, count) => e[`new ${element}`]!(info, count) as JavaObject,
    cloneArray: (element, array) => e[`clone ${element}`]!(array) as JavaObject,
  };
}
