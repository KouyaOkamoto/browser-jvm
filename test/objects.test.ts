import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, runTarget, type Support } from "../tools/compare/compare.ts";
import { buildTestSupport } from "./support/build.ts";

const fixtures = new URL("fixtures/objects/", import.meta.url).pathname;
let classes: string;
let support: Support;

before(() => {
  classes = mkdtempSync(join(tmpdir(), "bjvm-objects-"));
  support = buildTestSupport(classes);
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), classes, [support.nativeClasses]);
});
after(() => rmSync(classes, { recursive: true, force: true }));

const program = (mainClass: string) => ({ classPath: classes, mainClass, args: [], support });

async function assertMatches(mainClass: string) {
  const result = await compare(program(mainClass), javaTarget, browserJvmTarget);
  assert.deepEqual(result.differences, [], `${mainClass}: ${result.subject.stderr}`);
  return result.reference;
}

test("フィールド、コンストラクタ、継承、インターフェースが本物と一致する", async () => void (await assertMatches("Objects")));
test("すべての型の配列と多次元配列が本物と一致する", async () => void (await assertMatches("Arrays")));
test("instanceofとキャストが本物と一致する", async () => void (await assertMatches("Casts")));
test("クラスの初期化の順番が本物と一致する", async () => void (await assertMatches("Initialization")));

test("キャスト、配列への代入、範囲外、負の長さの例外が、メッセージまで本物と一致する", async () => {
  const cases = {
    CastFails: "ClassCastException", CastArrayFails: "ClassCastException", CastMixedFails: "ClassCastException",
    StoreFails: "ArrayStoreException", IndexFails: "ArrayIndexOutOfBoundsException",
    NegativeIndexFails: "ArrayIndexOutOfBoundsException", NegativeSizeFails: "NegativeArraySizeException",
  };
  await Promise.all(
    Object.entries(cases).map(async ([name, exception]) => {
      const { uncaught } = await assertMatches(name);
      assert.equal(uncaught[0]?.throwable[0]?.class, `java.lang.${exception}`);
    }),
  );
});

test("nullを使うと、どの操作でもNullPointerExceptionになる", async () => {
  // メッセージは次のタスクで合わせるので、ここでは例外の種類だけを比べる
  const names = ["NullGet", "NullPut", "NullCall", "NullInterface", "NullArray", "NullArrayStore", "NullLength", "NullClone"];
  await Promise.all(
    names.map(async (name) => {
      const run = await runTarget(browserJvmTarget, program(name));
      assert.equal(run.uncaught[0]?.throwable[0]?.class, "java.lang.NullPointerException", `${name}: ${run.stderr}`);
      assert.equal(run.stdout.toString(), "");
    }),
  );
});
