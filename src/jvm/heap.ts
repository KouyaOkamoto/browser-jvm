// WasmGCのオブジェクトを、JavaScriptから扱う関数。中身はWasmで書く。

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
  HEADER_HASH,
  HEADER_LOCK,
  newArray,
  nullableClass,
  nullableObject,
  OBJECT,
  type Element,
  storageOf,
  TARGET,
  TARGET_FIELDS,
  wasmType,
  kindOf,
} from "../translate/types.ts";
import { SIGNATURES, taskImports } from "./tasks.ts";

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
  /** ヘッダのハッシュ値。まだ決めていなければ0 */
  hash(object: JavaObject): number;
  setHash(object: JavaObject, hash: number): void;
  /** java.lang.invoke.ResolvedMethodNameに、呼び出し先を入れる。抽象メソッドならmethodはnull */
  setTarget(holder: JavaObject, method: JavaFunction | null, slot: number, id: number): void;
  targetMethod(holder: JavaObject): JavaFunction | null;
  arrayLength(array: JavaObject): number;
  setReference(array: JavaObject, index: number, value: JavaObject | null): void;
  newArray(element: Element, info: ClassInfo, length: number): JavaObject;
  cloneArray(element: Element, array: JavaObject): JavaObject;
  getElement(element: Element, array: JavaObject, index: number): unknown;
  setElement(element: Element, array: JavaObject, index: number, value: unknown): void;
  /** 範囲と型は、呼ぶ側で確かめておく */
  copyElements(element: Element, from: JavaObject, fromIndex: number, to: JavaObject, toIndex: number, count: number): void;
  /** タスク (src/jvm/tasks.ts) を最後まで動かす。Wasmのコードからも直接呼ぶ */
  run: JavaFunction;
  /** Javaの例外を、Wasmの例外として投げる */
  throw(object: JavaObject): never;
  /** タスクを、呼び出し元のWasmのコードに動かしてもらう */
  defer(task: unknown): never;
  thrown: WebAssembly.Tag;
  deferred: WebAssembly.Tag;
}

export function createHeap(stackLeft: WebAssembly.Global): Heap {
  const m = new ModuleBuilder();
  defineSharedTypes(m);
  const imported = {
    step: m.importFunc("task", "step", m.func([t.externref], [t.i32])),
    callee: m.importFunc("task", "callee", m.func([t.externref], [t.funcref])),
    argument: m.importFunc("task", "argument", m.func([t.externref, t.i32], [nullableObject])),
    intArgument: m.importFunc("task", "intArgument", m.func([t.externref, t.i32], [t.i32])),
    giveInt: m.importFunc("task", "giveInt", m.func([t.externref, t.i32], [])),
    give: m.importFunc("task", "give", m.func([t.externref, nullableObject], [])),
    fail: m.importFunc("task", "fail", m.func([t.externref, nullableObject], [])),
    result: m.importFunc("task", "result", m.func([t.externref], [nullableObject])),
  };
  const stack = m.importGlobal("jvm", "stackLeft", t.i32);
  const thrown = m.tag(m.func([nullableObject], []));
  const deferred = m.tag(m.func([t.externref], []));
  m.exportTag("thrown", thrown);
  m.exportTag("deferred", deferred);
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
  define("hash", [nullableObject], [t.i32], [...op.localGet(0), ...op.structGet(OBJECT, HEADER_HASH)]);
  define("setHash", [nullableObject, t.i32], [], [...op.localGet(0), ...op.localGet(1), ...op.structSet(OBJECT, HEADER_HASH)]);
  define("setTarget", [nullableObject, t.funcref, t.i32, t.i32], [], [
    ...op.localGet(0), ...op.localGet(1), ...op.localGet(2), ...op.localGet(3), ...op.refNull(CLASS), ...op.refNullFunc,
    ...op.structNew(TARGET), ...op.structSet(OBJECT, HEADER_LOCK),
  ]);
  define("targetMethod", [nullableObject], [t.funcref], [
    ...op.localGet(0), ...op.structGet(OBJECT, HEADER_LOCK), ...op.refCast(TARGET), ...op.structGet(TARGET, TARGET_FIELDS.method),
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
  for (const element of ELEMENTS) {
    const { object, data } = arrayTypes(element);
    const value = element === "L" ? nullableObject : wasmType[kindOf(element)];
    const isPacked = element !== "L" && storageOf(element) !== value;
    const elementsOf = (local: number) => [...op.localGet(local), ...op.refCast(object), ...op.structGet(object, ARRAY_DATA)];
    const get = !isPacked ? op.arrayGet(data) : element === "C" ? op.arrayGetU(data) : op.arrayGetS(data);
    define(`get ${element}`, [nullableObject, t.i32], [value], [...elementsOf(0), ...op.localGet(1), ...get]);
    define(`set ${element}`, [nullableObject, t.i32, value], [], [
      ...elementsOf(0), ...op.localGet(1), ...op.localGet(2), ...op.arraySet(data),
    ]);
    define(`copy ${element}`, [nullableObject, t.i32, nullableObject, t.i32, t.i32], [], [
      ...elementsOf(2), ...op.localGet(3), ...elementsOf(0), ...op.localGet(1), ...op.localGet(4), ...op.arrayCopy(data, data),
    ]);
  }
  define("throw", [nullableObject], [], [...op.localGet(0), ...op.throw(thrown)]);
  define("defer", [t.externref], [], [...op.localGet(0), ...op.throw(deferred)]);

  // タスクが頼んだ呼び出しを、1つずつ行う。JavaScriptは呼び出しの合間にだけ動くので、どのメソッドの途中でも中断できる
  const [task, stackBefore] = [0, 1];
  const argument = (index: number, kind: string) => [
    ...op.localGet(task), ...op.i32Const(index), ...op.call(kind === "i" ? imported.intArgument : imported.argument),
  ];
  define(
    "run", [t.externref], [nullableObject],
    [
      ...op.globalGet(stack), ...op.localSet(stackBefore),
      ...op.loopStart,
      ...op.blockResult(nullableObject),
      ...op.blockStart,
      // 0なら終わり、それ以外はSIGNATURESの番号に1を足した値
      ...op.localGet(task), ...op.call(imported.step), ...op.localTee(2), ...op.brIf(0),
      ...op.localGet(task), ...op.call(imported.result), ...op.return,
      ...op.end,
      ...op.tryTable(thrown, 0),
      ...SIGNATURES.map(() => op.blockStart).flat(),
      ...op.localGet(2), ...op.i32Const(1), ...op.i32Sub, ...op.brTable(SIGNATURES.map((_, i) => i), 0),
      ...SIGNATURES.flatMap((signature, i) => {
        const [params, result] = [[...signature.slice(0, -1)], signature.at(-1)];
        const typeFor = (kind: string) => (kind === "i" ? t.i32 : nullableObject);
        const type = m.func(params.map(typeFor), result === "V" ? [] : [typeFor(result!)]);
        const call = [
          ...params.flatMap((kind, k) => argument(k, kind)),
          ...op.localGet(task), ...op.call(imported.callee), ...op.refCast(type), ...op.callRef(type),
        ];
        const local = result === "i" ? 4 : 3;
        return [
          ...op.end,
          ...call,
          ...(result === "V"
            ? [...op.localGet(task), ...op.refNull(OBJECT)]
            : [...op.localSet(local), ...op.localGet(task), ...op.localGet(local)]),
          ...op.call(result === "i" ? imported.giveInt : imported.give),
          // 残りのblock、try_table、例外を受け取るblockの外のloopへ戻る
          ...op.br(SIGNATURES.length - 1 - i + 2),
        ];
      }),
      ...op.end,
      ...op.unreachable,
      ...op.end,
      ...op.localSet(3),
      ...op.localGet(stackBefore), ...op.globalSet(stack),
      ...op.localGet(task), ...op.localGet(3), ...op.call(imported.fail),
      ...op.br(0),
      ...op.end,
      ...op.unreachable,
    ],
    [t.i32, t.i32, nullableObject, t.i32],
  );
  let heap: Heap;
  const e = new WebAssembly.Instance(new WebAssembly.Module(m.build()), {
    task: taskImports((object) => heap.throw(object)),
    jvm: { stackLeft },
  }).exports as Record<string, JavaFunction>;
  return (heap = {
    ...(e as unknown as Heap),
    getElement: (element, array, index) => e[`get ${element}`]!(array, index),
    setElement: (element, array, index, value) => void e[`set ${element}`]!(array, index, value),
    copyElements: (element, ...rest) => void e[`copy ${element}`]!(...rest),
    newArray: (element, info, count) => e[`new ${element}`]!(info, count) as JavaObject,
    cloneArray: (element, array) => e[`clone ${element}`]!(array) as JavaObject,
  });
}
