import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACC_NATIVE, parseClass } from "../src/classfile/parser.ts";
import { decode } from "../src/translate/instructions.ts";
import { MANY_BRANCHES, WIDE_OVERFLOWS } from "./support/generated.ts";
import { generateProgram } from "../tools/random/generate.ts";
import { build, prepare, runInChrome, runInJava, runInNode, type Outcome } from "../tools/random/run.ts";

const COUNT = 1000;
const SEED = 1;

test(`ランダムに生成した${COUNT}個の計算と例外のプログラムで、NodeとChromeの結果が本物と一致する`, async (t) => {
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
  await t.test("Node（すべて振り分け方式で変換）", async () =>
    assert.deepEqual(differences(await runInNode(prepared, true)), []));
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
    require(0xbf, 0xbf); // athrow
    assert.deepEqual(missing, []);
  });
});

test("同じ種からは、同じプログラムができる", () => {
  assert.equal(generateProgram(7, "P"), generateProgram(7, "P"));
  assert.notEqual(generateProgram(7, "P"), generateProgram(8, "P"));
});

test("境界値、分岐、例外、丸め、スタックの使いすぎのプログラムが、Chromeでも本物と一致する", async (t) => {
  const files = ["Boundaries", "ControlFlow", "DivideByZero", "Overflow", "Rounding"];
  const source = (name: string) => readFileSync(new URL(`fixtures/calc/${name}.java`, import.meta.url), "utf8");
  const compiled = build({
    ...Object.fromEntries(files.map((name) => [name, source(name)])),
    ...WIDE_OVERFLOWS,
    ...MANY_BRANCHES,
  });
  t.after(compiled.dispose);
  // 1つのファイルに、mainを持つクラスがいくつもある
  const names = Object.keys(compiled.classes).filter((name) =>
    parseClass(compiled.classes[name]!).methods.some((method) => method.name === "main"),
  );
  assert.ok(names.length > files.length + Object.keys(WIDE_OVERFLOWS).length);
  const prepared = { ...compiled, names };
  const expected = runInJava(prepared);
  assert.ok(expected.some(({ end }) => end === "java.lang.StackOverflowError"));
  const actual = await runInChrome(prepared);
  names.forEach((name, i) => {
    assert.equal(actual[i]!.end, expected[i]!.end, name);
    assert.ok(actual[i]!.stdout === expected[i]!.stdout, `${name}の標準出力が違う`);
  });
});
