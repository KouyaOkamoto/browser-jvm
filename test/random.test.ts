import { test } from "node:test";
import assert from "node:assert/strict";
import { ACC_NATIVE, parseClass } from "../src/classfile/parser.ts";
import { decode } from "../src/translate/instructions.ts";
import { generateProgram } from "../tools/random/generate.ts";
import { prepare, runInChrome, runInJava, runInNode, type Outcome } from "../tools/random/run.ts";

const COUNT = 1000;
const SEED = 1;

test(`ランダムに生成した${COUNT}個の計算プログラムで、NodeとChromeの結果が本物と一致する`, async (t) => {
  const prepared = prepare(SEED, COUNT);
  t.after(prepared.dispose);
  const expected = runInJava(prepared);
  assert.equal(expected.length, COUNT);
  const differences = (actual: Outcome[]) => {
    assert.equal(actual.length, COUNT);
    return actual.flatMap((outcome, i) => {
      const same = outcome.stdout === expected[i]!.stdout && outcome.end === expected[i]!.end;
      return same ? [] : [{ program: prepared.names[i], expected: expected[i]!.end, actual: outcome.end }];
    });
  };

  // 何も出さないプログラムや、すぐに例外で終わるプログラムばかりでは確認にならない
  assert.ok(expected.every(({ stdout }) => stdout.length > 0));
  assert.ok(expected.filter(({ end }) => end === "return").length > COUNT * 0.7);
  assert.ok(expected.some(({ end }) => end.startsWith("java.lang.ArithmeticException")));

  await t.test("Node", async () => assert.deepEqual(differences(await runInNode(prepared)), []));
  await t.test("Chrome", async () => assert.deepEqual(differences(await runInChrome(prepared)), []));

  await t.test("計算と制御の命令が、すべて使われている", () => {
    const used = new Set<number>();
    for (const bytes of Object.values(prepared.classes)) {
      for (const { flags, code } of parseClass(bytes).methods) {
        if (code && !(flags & ACC_NATIVE)) for (const { opcode } of decode(code.bytes)) used.add(opcode);
      }
    }
    const missing: string[] = [];
    const require = (from: number, to: number) => {
      for (let opcode = from; opcode <= to; opcode++) if (!used.has(opcode)) missing.push(opcode.toString(16));
    };
    require(0x60, 0x83); // 演算
    require(0x84, 0x93); // iincと型変換
    require(0x94, 0x98); // 比較
    require(0x99, 0xa4); // 条件分岐
    require(0xa7, 0xa7); // goto
    require(0xaa, 0xab); // switch
    require(0xac, 0xaf); // 値を返すreturn
    require(0xb8, 0xb8); // invokestatic
    assert.deepEqual(missing, []);
  });
});

test("同じ種からは、同じプログラムができる", () => {
  assert.equal(generateProgram(7, "P"), generateProgram(7, "P"));
  assert.notEqual(generateProgram(7, "P"), generateProgram(8, "P"));
});
