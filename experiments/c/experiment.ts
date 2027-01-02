// 実験C: 小さなモジュールを大量に読み込む時間とメモリを、まとめた場合と比べる。
import { ModuleBuilder, op, t } from "../../src/wasm/encoder.ts";
import { checker, type Experiment } from "../experiment.ts";

const MULTIPLIER = 6364136223846793005n;

/**
 * 関数first〜first+count-1を持つモジュール。関数kは、Javaの小さなメソッドを模したもので、
 * オブジェクトのlongフィールドを更新し、最初の関数以外は1つ前の関数を呼べる形にする。
 * 定数にkを使うので、エンジンが同じモジュールとして使い回すことはない。
 */
function moduleBytes(first: number, count: number): Uint8Array<ArrayBuffer> {
  const m = new ModuleBuilder();
  const object = m.structGroup([{ fields: [t.i64] }]);
  const type = m.func([t.refNull(object), t.i64, t.i32], [t.i64]);
  // 前のモジュールの最後の関数をインポートし、モジュール間のリンクも時間に含める
  const previous = first === 0 ? undefined : m.importFunc("previous", "last", type);
  const createType = m.func([], [t.ref(object)]);
  let last = previous;
  for (let k = first; k < first + count; k++) {
    // f(o, x, depth): o.v = o.v * M + (x ^ k); depth > 0なら前の関数へ続く
    const update = [
      ...op.localGet(0),
      ...op.localGet(0), ...op.structGet(object, 0), ...op.i64Const(MULTIPLIER), ...op.i64Mul,
      ...op.localGet(1), ...op.i64Const(BigInt(k)), ...op.i64Xor, ...op.i64Add,
      ...op.structSet(object, 0),
    ];
    const read = [...op.localGet(0), ...op.structGet(object, 0)];
    const next =
      last === undefined
        ? read
        : [
            ...op.localGet(2),
            ...op.ifElse(
              t.i64,
              [
                ...op.localGet(0), ...op.localGet(1), ...op.localGet(2), ...op.i32Const(1), ...op.i32Sub,
                ...op.call(last),
              ],
              read,
            ),
          ];
    last = m.define(type, [], [...update, ...next]);
    m.exportFunc(`f${k}`, last);
  }
  m.exportFunc("last", last!);
  if (first === 0) m.exportFunc("create", m.define(createType, [], [...op.i64Const(1n), ...op.structNew(object)]));
  return m.build();
}

const experiment: Experiment = async ({ functions, perModule }, host) => {
  const { checks, check } = checker();
  const binaries: Uint8Array<ArrayBuffer>[] = [];
  for (let first = 0; first < functions; first += perModule) {
    binaries.push(moduleBytes(first, Math.min(perModule, functions - first)));
  }
  const memoryBefore = await host.memory();

  const t0 = performance.now();
  const modules = binaries.map((bytes) => new WebAssembly.Module(bytes));
  const t1 = performance.now();
  const instances: WebAssembly.Instance[] = [];
  for (const module of modules) {
    const previous = instances.at(-1)?.exports;
    instances.push(new WebAssembly.Instance(module, previous ? { previous } : {}));
  }
  const t2 = performance.now();

  // 1回ずつ呼ぶ。エンジンは初回の呼び出しで関数を機械語にするため、その時間もここに入る
  const object = (instances[0]!.exports.create as () => unknown)();
  const results: bigint[] = [];
  for (let k = 0; k < functions; k++) {
    const f = instances[Math.floor(k / perModule)]!.exports[`f${k}`] as (...args: unknown[]) => bigint;
    results.push(f(object, 7n, 0));
  }
  const t3 = performance.now();
  const memoryAfter = await host.memory();

  await check(`${functions}個の関数が、すべて正しい結果を返す`, () => {
    let value = 1n;
    return results.every((result, k) => {
      value = BigInt.asIntN(64, value * MULTIPLIER + (7n ^ BigInt(k)));
      return result === value;
    });
  });
  await check("モジュールをまたいで関数を続けて呼べる", () => {
    const depth = Math.min(100, functions - 1);
    const fresh = (instances[0]!.exports.create as () => unknown)();
    const last = instances.at(-1)!.exports.last as (...args: unknown[]) => bigint;
    let value = 1n;
    for (let k = functions - 1; k >= functions - 1 - depth; k--) {
      value = BigInt.asIntN(64, value * MULTIPLIER + (7n ^ BigInt(k)));
    }
    return last(fresh, 7n, depth) === value;
  });

  return {
    checks,
    measurements: {
      modules: modules.length,
      wasmBytes: binaries.reduce((sum, bytes) => sum + bytes.length, 0),
      compileMs: t1 - t0,
      instantiateMs: t2 - t1,
      firstCallMs: t3 - t2,
      totalMs: t3 - t0,
      memoryMiB: (memoryAfter - memoryBefore) / 2 ** 20,
    },
  };
};
export default experiment;
