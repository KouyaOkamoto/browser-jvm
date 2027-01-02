// スタックトレース。JavaScriptのスタックに出るWasmの関数の番号と位置から、Javaのメソッドと行を求める。

import type { ClassFile, Method } from "../classfile/parser.ts";
import type { TranslatedFunction } from "../translate/class.ts";
import { external } from "./natives.ts";

/** トレースに必要な、クラスの情報 */
export interface TracedClass {
  name: string;
  file?: ClassFile;
  functions: ReadonlyMap<number, TranslatedFunction>;
}

export interface Frame<C extends TracedClass = TracedClass> {
  owner: C;
  method: Method;
  /** 動いていた命令の位置 */
  at: number;
}

let modules = 0;
/** 変換するモジュールに付ける、重ならない名前。V8は、これをスタックトレースのURLに入れる */
export const newModuleName = (): string => `java${modules++}`;
const WASM_FRAME = /wasm:\/\/wasm\/(java\d+)-[0-9a-f]+:wasm-function\[(\d+)\]:0x([0-9a-f]+)/g;
/** 本物のJavaが1つの例外に残すフレームの数 */
export const MAX_FRAMES = 1024;
/** JVMの内部の関数や、後で取り除くコンストラクタの分も読む */
const CAPTURED_FRAMES = 2 * MAX_FRAMES;

/** JavaScriptのスタックを、途中で切らずに残すエラーを作る */
export function withFullStack<E extends Error>(create: () => E): E {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = CAPTURED_FRAMES;
  try {
    return create();
  } finally {
    Error.stackTraceLimit = limit;
  }
}

/** エラーを作ったときに動いていたJavaのメソッドを、内側から順に返す。省けば、今動いているメソッド */
export function captureFrames<C extends TracedClass>(
  classes: ReadonlyMap<string, C>,
  error = withFullStack(() => new Error()),
): Frame<C>[] {
  const stack = error.stack ?? "";
  return Array.from(stack.matchAll(WASM_FRAME), ([, module, index, offset]) => {
    const owner = classes.get(module!);
    const translated = owner?.functions.get(Number(index));
    // 初期化の確認など、メソッドではない関数は除く
    if (!owner || !translated) return [];
    return [{ owner, method: translated.method, at: instructionAt(translated, parseInt(offset!, 16)) }];
  }).flat();
}

/** java.baseが、トレースに出さないと決めているメソッドか。メソッドハンドルの中継などに付いている */
export const isHiddenMethod = ({ method }: Frame): boolean =>
  method.annotationTypes.includes("Ljdk/internal/vm/annotation/Hidden;");
/** トレースに出さないフレームか。隠しクラスのメソッドも出さない */
export const isHidden = (frame: Frame): boolean => isHiddenMethod(frame) || (frame.owner.file?.isHidden ?? false);

/** Wasmの位置より前で始まる、最後の命令の位置 */
function instructionAt({ start, positions }: TranslatedFunction, offset: number): number {
  let [low, high] = [0, positions.length / 2];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (start + positions[2 * middle]! <= offset) low = middle + 1;
    else high = middle;
  }
  return low === 0 ? 0 : positions[2 * low - 1]!;
}

/** 行番号。分からなければundefined */
export function lineOf({ method, at }: Frame): number | undefined {
  return method.code?.lines.filter((entry) => entry.start <= at).toSorted((a, b) => a.start - b.start).at(-1)?.line;
}

/** printStackTraceと同じ形の1行 */
export function describeFrame(frame: Frame, module: string): string {
  const { owner, method } = frame;
  const line = lineOf(frame);
  const source = owner.file?.sourceFile;
  const where = !method.code
    ? "Native Method"
    : source === undefined ? "Unknown Source" : line === undefined ? source : `${source}:${line}`;
  return `${module}${external(owner.name)}.${method.name}(${where})`;
}
