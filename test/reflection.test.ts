import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";

const fixtures = new URL("fixtures/reflection", import.meta.url).pathname;
let work: string;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-reflection-"));
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), work);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string): Promise<void> {
  const { differences, subject } = await compare({ classPath: work, mainClass, args: [] }, javaTarget, browserJvmTarget);
  assert.deepEqual(differences, [], subject.stderr);
}

test("アノテーションとrecordの情報が本物と一致する", () => assertMatches("Annotations"));
test("メンバーの一覧、呼び出し、例外、代理のオブジェクトが本物と一致する", () => assertMatches("Members"));

test("java.lang.reflect.Arrayの型の変換と例外が本物と一致する", () => assertMatches("ArrayAccess"));

test("リフレクションの結果が、Chromeでも本物と一致する", async (t) => {
  const names = ["Annotations", "ArrayAccess", "Members"];
  const prepared = build(Object.fromEntries(names.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")])));
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
