import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";
import { buildTestSupport } from "./support/build.ts";

const fixtures = new URL("fixtures/lambda", import.meta.url).pathname;
const programs = readdirSync(fixtures).map((name) => name.replace(".java", "")).sort();
let work: string;
let support: ReturnType<typeof buildTestSupport>;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-lambda-"));
  support = buildTestSupport(work);
  compileJava(programs.map((name) => join(fixtures, `${name}.java`)), join(work, "classes"), [support.nativeClasses]);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string) {
  const program = { classPath: join(work, "classes"), mainClass, args: [], support };
  const result = await compare(program, javaTarget, browserJvmTarget);
  assert.deepEqual(result.differences, [], result.subject.stderr);
}

test("ラムダとメソッド参照が本物と一致する", () => assertMatches("Lambdas"));
test("invokedynamicによる文字列の連結が本物と一致する", () => assertMatches("Concatenation"));
test("メソッドハンドルとVarHandleが、例外のメッセージまで本物と一致する", () => assertMatches("Handles"));
test("record、enum、sealed、switchのパターンマッチが本物と一致する", () => assertMatches("Bootstraps"));
test("Streamが本物と一致する", () => assertMatches("Streams"));

test("ラムダ、メソッドハンドル、Streamが、Chromeでも本物と一致する", async (t) => {
  const prepared = build(Object.fromEntries(programs.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")])));
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
