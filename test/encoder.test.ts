import { test } from "node:test";
import assert from "node:assert/strict";
import { ModuleBuilder, op, t } from "../src/wasm/encoder.ts";

const instantiate = (m: ModuleBuilder, imports: WebAssembly.Imports = {}) =>
  new WebAssembly.Instance(new WebAssembly.Module(m.build()), imports).exports as Record<string, any>;

test("i32とi64の定数を境界値まで正しく書き出す", () => {
  const i64s = [0n, 63n, 64n, -64n, -65n, 2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 63n)];
  const i32s = [0, 63, 64, -64, -65, 127, 128, 2 ** 31 - 1, -(2 ** 31)];
  const m = new ModuleBuilder();
  const long = m.func([], [t.i64]);
  const int = m.func([], [t.i32]);
  i64s.forEach((v, i) => m.exportFunc(`l${i}`, m.define(long, [], op.i64Const(v))));
  i32s.forEach((v, i) => m.exportFunc(`i${i}`, m.define(int, [], op.i32Const(v))));
  const e = instantiate(m);
  assert.deepEqual(i64s.map((_, i) => e[`l${i}`]()), i64s);
  assert.deepEqual(i32s.map((_, i) => e[`i${i}`]()), i32s);
});

test("インポートした関数とローカル変数、ループを使える", () => {
  const m = new ModuleBuilder();
  const tick = m.importFunc("js", "tick", m.func([], []));
  // sum(n): nから1までを足し、1回ごとにtickを呼ぶ
  const sum = m.define(m.func([t.i64], [t.i64]), [t.i64], [
    ...op.loop([
      ...op.call(tick),
      ...op.localGet(1), ...op.localGet(0), ...op.i64Add, ...op.localSet(1),
      ...op.localGet(0), ...op.i64Const(1n), ...op.i64Sub, ...op.localTee(0),
      ...op.i64Const(0n), ...op.i64Ne, ...op.brIf(0),
    ]),
    ...op.localGet(1),
  ]);
  m.exportFunc("sum", sum);
  let ticks = 0;
  assert.equal(instantiate(m, { js: { tick: () => ticks++ } }).sum(1000n), 500500n);
  assert.equal(ticks, 1000);
});

test("インポートの後に足した関数でも番号がずれない", () => {
  const m = new ModuleBuilder();
  const type = m.func([], [t.i32]);
  const own = m.define(type, [], op.i32Const(1));
  assert.throws(() => m.importFunc("js", "late", type), /インポート/);
  m.exportFunc("own", own);
  assert.equal(instantiate(m).own(), 1);
});
