import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";

const fixtures = new URL("fixtures/files", import.meta.url).pathname;
let work: string;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-files-"));
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), work);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string): Promise<void> {
  const { differences, subject } = await compare({ classPath: work, mainClass, args: [] }, javaTarget, browserJvmTarget, 120_000);
  assert.deepEqual(differences, [], subject.stderr);
}

test("java.ioのファイルの読み書きが、エラーのメッセージまで本物と一致する", () => assertMatches("OldFiles"));
test("java.nio.fileとFileChannelが、エラーのメッセージまで本物と一致する", () => assertMatches("NewFiles"));
test("JDKの設定ファイルを読む機能が、本物と一致する", () => assertMatches("JdkFiles"));
test("環境変数が、本物と一致する", () => assertMatches("Environment"));

test("Nodeの入口で動かしたプログラムは、手元のファイルを変えない", async () => {
  const before = readdirSync(work);
  await assertMatches("OldFiles");
  assert.deepEqual(readdirSync(work), before);
});

test("ファイルの読み書きが、Chromeでも本物と一致する", async (t) => {
  const names = ["OldFiles", "NewFiles", "JdkFiles"];
  const prepared = build(Object.fromEntries(names.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")])));
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
