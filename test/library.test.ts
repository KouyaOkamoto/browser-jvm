import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, runTarget } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";
import { buildTestSupport } from "./support/build.ts";

const fixtures = new URL("fixtures/library", import.meta.url).pathname;
// 文字列の連結に使うinvokedynamicは、フェーズ3で作る
const INLINE_CONCATENATION = ["-XDstringConcat=inline"];
let work: string;
let support: ReturnType<typeof buildTestSupport>;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-library-"));
  support = buildTestSupport(work);
  const sources = readdirSync(fixtures).map((name) => join(fixtures, name));
  compileJava(sources, join(work, "classes"), [support.nativeClasses], INLINE_CONCATENATION);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string) {
  const program = { classPath: join(work, "classes"), mainClass, args: [], support };
  const result = await compare(program, javaTarget, browserJvmTarget);
  assert.deepEqual(result.differences, [], result.subject.stderr);
}

test("Stringと数値の文字列への変換が本物と一致する", () => assertMatches("Strings"));
test("HashMapとArrayListが本物と一致する", () => assertMatches("Collections"));
test("BigDecimalとBigIntegerが本物と一致する", () => assertMatches("Decimals"));

test("Classの情報、フィールドのリフレクション、Atomicのクラスが本物と一致する", () => assertMatches("Reflection"));

test("要素の大きさと合わない読み書きと、オブジェクトの外のメモリが本物と一致する", () => assertMatches("Buffers"));

test("まだ動かないラムダまで進むと、標準ライブラリの中でも、メソッド名と呼び出し元を出して落ちる", async () => {
  const program = { classPath: join(work, "classes"), mainClass: "PrimitiveSort", args: [], support };
  const run = await runTarget(browserJvmTarget, program);
  assert.equal(run.exitCode, 70);
  assert.equal(run.problem, "未実装: java.util.DualPivotQuicksort.sort");
  assert.match(run.stderr, /未実装: java\.util\.DualPivotQuicksort\.sort: invokedynamic/);
  assert.match(run.stderr, /\tat java\.base\/java\.util\.Arrays\.sort\(Arrays\.java:\d+\)\n\tat PrimitiveSort\.main\(PrimitiveSort\.java:8\)/);
});

test("標準ライブラリのテストが、Chromeでも本物と一致する", async (t) => {
  const names = ["Strings", "Collections", "Decimals", "Reflection", "Buffers"];
  const sources = Object.fromEntries(names.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")]));
  const prepared = build(sources, INLINE_CONCATENATION);
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
