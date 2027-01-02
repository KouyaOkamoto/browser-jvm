// Javaのメソッドを呼ぶ必要がある処理を、JavaScriptで書く仕組み。
// JavaScriptからWasmを呼ぶと、その先でJSPIによる中断ができない。そこで処理をジェネレータで書き、
// 呼び出しをyieldで頼む。heap.tsのrunが、Wasmの中からその呼び出しを行う。docs/adr/0005-exceptions.mdを参照。

import type { JavaFunction, JavaObject } from "./heap.ts";

export type Reference = JavaObject | null;

/** タスクから呼べるメソッドの形。引数はすべて参照で、thisを含む */
export const SIGNATURES = [
  { params: 0, returns: false },
  { params: 1, returns: false },
  { params: 2, returns: false },
  { params: 3, returns: false },
  { params: 1, returns: true },
  { params: 2, returns: true },
] as const;

export interface Call {
  method: JavaFunction;
  signature: number;
  args: Reference[];
}

/** yieldの結果は、呼んだメソッドの戻り値。Javaの例外はThrownとして投げられる */
export type Task<T> = Generator<Call, T, Reference>;

/** タスクの中で扱う、Javaの例外 */
export class Thrown extends Error {
  readonly object: JavaObject;

  constructor(object: JavaObject) {
    super("Javaの例外");
    this.object = object;
  }
}

export function call(method: JavaFunction, returns: boolean, ...args: Reference[]): Call {
  const signature = SIGNATURES.findIndex((s) => s.params === args.length && s.returns === returns);
  if (signature < 0) throw new Error(`タスクから呼べない形のメソッド (引数${args.length}個)`);
  return { method, signature, args };
}

/** Wasmに渡す、動いている途中のタスク */
export class Running {
  readonly generator: Task<unknown>;
  call: Call | undefined;
  given: Reference = null;
  failure: Thrown | undefined;
  result: unknown;

  constructor(generator: Task<unknown>) {
    this.generator = generator;
  }

  /** 次の呼び出しか、終わりまで進める */
  step(): number {
    const { failure } = this;
    this.failure = undefined;
    const { done, value } = failure ? this.generator.throw(failure) : this.generator.next(this.given);
    if (done) {
      this.result = value;
      return 0;
    }
    this.call = value;
    return value.signature + 1;
  }
}

export const taskImports = (throwObject: (object: JavaObject) => never) => ({
  step: (task: Running) => {
    try {
      return task.step();
    } catch (error) {
      if (error instanceof Thrown) throwObject(error.object);
      throw error;
    }
  },
  callee: (task: Running) => task.call!.method,
  argument: (task: Running, index: number) => task.call!.args[index],
  give: (task: Running, value: Reference) => void (task.given = value),
  fail: (task: Running, object: JavaObject) => void (task.failure = new Thrown(object)),
  // 数値の結果は、型ごとの関数で受け取る
  result: (task: Running) => (typeof task.result === "object" ? task.result : null),
});
