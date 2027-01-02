// 実験B: 1つのWorker内で、JSPIを使って100本の処理を切り替えられるか。1回の切り替え時間も測る。
import { ModuleBuilder, op, t } from "../../src/wasm/encoder.ts";
import { checker, type Experiment } from "../experiment.ts";

// TypeScriptの標準の型定義にJSPIがないため、使う分だけ宣言する
const jspi = WebAssembly as unknown as {
  Suspending: new (f: (...args: any[]) => unknown) => WebAssembly.ImportValue;
  promising(f: unknown): (...args: any[]) => Promise<any>;
};

const compile = (m: ModuleBuilder) => new WebAssembly.Module(m.build());

/** yieldを呼ぶだけのモジュール。中断がWasmのモジュールをまたぐことを確かめるために分ける */
function schedulerModule() {
  const m = new ModuleBuilder();
  const type = m.func([t.i32], []);
  const yieldToNext = m.importFunc("js", "yield", type);
  m.exportFunc("safepoint", m.define(type, [], [...op.localGet(0), ...op.call(yieldToNext)]));
  return compile(m);
}

/**
 * run(id, switches, depth): depth段まで再帰してから、switches回yieldする。
 * 毎回 x = x * 31 + id をローカル変数で計算するので、切り替えで値が混ざれば結果が変わる。
 */
function taskModule() {
  const m = new ModuleBuilder();
  const type = m.func([t.i64, t.i32, t.i32], [t.i64]);
  const safepoint = m.importFunc("scheduler", "safepoint", m.func([t.i32], []));
  const self = 1;
  const body = [
    ...op.localGet(2),
    ...op.ifElse(
      t.i64,
      [
        ...op.localGet(0), ...op.localGet(1), ...op.localGet(2), ...op.i32Const(1), ...op.i32Sub, ...op.call(self),
        // 戻ってきた後に自分の引数を使い、途中のフレームも復元されていることを確かめる
        ...op.localGet(0), ...op.i64Add,
      ],
      [
        ...op.loop([
          ...op.localGet(1), ...op.call(safepoint),
          ...op.localGet(3), ...op.i64Const(31n), ...op.i64Mul, ...op.localGet(0), ...op.i64Add, ...op.localSet(3),
          ...op.localGet(1), ...op.i32Const(1), ...op.i32Sub, ...op.localTee(1), ...op.brIf(0),
        ]),
        ...op.localGet(3),
      ],
    ),
  ];
  m.exportFunc("run", m.define(type, [t.i64], body));
  return compile(m);
}

function expected(id: bigint, switches: number, depth: number): bigint {
  let x = 0n;
  for (let i = 0; i < switches; i++) x = BigInt.asIntN(64, x * 31n + id);
  return BigInt.asIntN(64, x + id * BigInt(depth));
}

/** 順番待ちの列。yieldした処理を最後尾に置き、先頭を再開する */
class RoundRobin {
  #waiting: (() => void)[] = [];
  switches = 0;
  yield = (): Promise<void> => {
    this.switches++;
    return new Promise((resolve) => {
      this.#waiting.push(resolve);
      this.#waiting.shift()!();
    });
  };
  /** 全員が最初のyieldに着くまで、誰も再開しない */
  hold(): Promise<void> {
    this.switches++;
    return new Promise((resolve) => this.#waiting.push(resolve));
  }
  next(): void {
    this.#waiting.shift()?.();
  }
}

const experiment: Experiment = async ({ tasks, switches, depth }) => {
  const { checks, check } = checker();
  const [scheduler, task] = [schedulerModule(), taskModule()];

  const link = (yieldImport: WebAssembly.ImportValue) => {
    const { exports } = new WebAssembly.Instance(scheduler, { js: { yield: yieldImport } });
    return new WebAssembly.Instance(task, { scheduler: exports }).exports.run;
  };

  /** 全部の処理を最後まで動かす。処理iのidはi+1 */
  const runAll = async (trace?: number[]) => {
    const queue = new RoundRobin();
    let started = 0;
    const onYield = trace
      ? (remaining: number) => {
          trace.push(remaining);
          return started < tasks ? queue.hold() : queue.yield();
        }
      : () => (started < tasks ? queue.hold() : queue.yield());
    const run = jspi.promising(link(new jspi.Suspending(onYield)));
    const startedAt = performance.now();
    const results: Promise<bigint>[] = [];
    while (started < tasks) {
      results.push(run(BigInt(started + 1), switches, depth).finally(() => queue.next()));
      started++;
    }
    queue.next();
    const values = await Promise.all(results);
    return { values, elapsedMs: performance.now() - startedAt, switches: queue.switches };
  };

  // 1回目はWasmのコンパイルを含むため、測るのは2回目
  const trace: number[] = [];
  const first = await runAll(trace);
  const second = await runAll();

  await check(`${tasks}本の処理が、すべて正しい結果で終わる`, () =>
    [first, second].every(({ values }) =>
      values.every((value, i) => value === expected(BigInt(i + 1), switches, depth))));
  await check("全部の処理が1回ずつ順番に進む", () => {
    // 残り回数は、全員が同じ値を報告してから1つ減る
    const order = Array.from({ length: switches * tasks }, (_, i) => switches - Math.floor(i / tasks));
    return trace.length === order.length && trace.every((remaining, i) => remaining === order[i]);
  });
  await check("間にJavaScriptの呼び出しが挟まると、中断できずSuspendErrorになる", async () => {
    const inner = link(new jspi.Suspending(async () => {})) as (...args: unknown[]) => bigint;
    const m = new ModuleBuilder();
    const js = m.importFunc("js", "call", m.func([], []));
    m.exportFunc("run", m.define(m.func([], []), [], op.call(js)));
    const outer = new WebAssembly.Instance(compile(m), { js: { call: () => void inner(1n, 1, 0) } });
    try {
      await jspi.promising(outer.exports.run)();
      return "中断できてしまった";
    } catch (error) {
      return (error as Error).name === "SuspendError" || error;
    }
  });
  await check("未変換メソッドをJavaScriptで変換し、関数参照で受け取ってから呼べば中断できる", async () => {
    // 変換されるメソッド: yieldしてから引数に1を足す
    const target = () => {
      const m = new ModuleBuilder();
      const safepoint = m.importFunc("scheduler", "safepoint", m.func([t.i32], []));
      m.exportFunc("method", m.define(m.func([t.i64], [t.i64]), [], [
        ...op.i32Const(0), ...op.call(safepoint), ...op.localGet(0), ...op.i64Const(1n), ...op.i64Add,
      ]));
      return compile(m);
    };
    const m = new ModuleBuilder();
    const methodType = m.func([t.i64], [t.i64]);
    const translate = m.importFunc("js", "translate", m.func([], [t.ref(methodType)]));
    m.exportFunc("run", m.define(methodType, [], [
      ...op.localGet(0), ...op.call(translate), ...op.callRef(methodType),
    ]));
    let suspended = 0;
    const suspending = new jspi.Suspending(async () => void suspended++);
    const { exports } = new WebAssembly.Instance(scheduler, { js: { yield: suspending } });
    const caller = new WebAssembly.Instance(compile(m), {
      js: { translate: () => new WebAssembly.Instance(target(), { scheduler: exports }).exports.method },
    });
    return (await jspi.promising(caller.exports.run)(41n)) === 42n && suspended === 1;
  });

  // 比較のため、中断せずに同じ回数だけJavaScriptを呼ぶ時間
  let calls = 0;
  const plain = link(() => void calls++) as (...args: unknown[]) => bigint;
  plain(1n, 1000, 0);
  const plainStart = performance.now();
  for (let i = 0; i < tasks; i++) plain(BigInt(i + 1), switches, depth);
  const plainMs = performance.now() - plainStart;

  return {
    checks,
    measurements: {
      switches: second.switches,
      elapsedMs: second.elapsedMs,
      microsecondsPerSwitch: (second.elapsedMs * 1000) / second.switches,
      microsecondsPerPlainCall: (plainMs * 1000) / (tasks * switches),
    },
  };
};
export default experiment;
