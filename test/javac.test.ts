import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";

const MAIN = "CompileAndRun";
const sourcePath = new URL(`fixtures/javac/${MAIN}.java`, import.meta.url).pathname;
const source = readFileSync(sourcePath, "utf8");

test("javacのエラーの行番号とメッセージ、できたclassの中身、その実行結果が本物と一致する", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "bjvm-javac-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  compileJava([sourcePath], work);
  const program = { classPath: work, mainClass: MAIN, args: [] };
  const { differences, reference, subject } = await compare(program, javaTarget, browserJvmTarget, 120_000);
  assert.match(reference.stdout.toString("utf8"), /円1\.5、大きな円、箱12/);
  assert.deepEqual(differences, [], subject.stderr);
});

test("Chromeの中のjavacで作ったclassを、そのまま実行できる", async (t) => {
  const prepared = build({ [MAIN]: source });
  t.after(prepared.dispose);
  const expected = runInJava(prepared);
  assert.match(expected[0]!.stdout, /円1\.5、大きな円、箱12/);
  assert.deepEqual(await runInChrome(prepared), expected);
});

test("javacがファイルのソースをコンパイルし、クラスパスに書いたclassを、そのまま実行できる", async (t) => {
  const name = "CompileFiles";
  const path = new URL(`fixtures/javac/${name}.java`, import.meta.url).pathname;
  const work = mkdtempSync(join(tmpdir(), "bjvm-javac-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  compileJava([path], work);
  // 作ったclassは、クラスパスの最後のディレクトリに入る
  const program = { classPath: `${work}:${mkdtempSync(join(work, "output-"))}`, mainClass: name, args: [] };
  const { differences, reference, subject } = await compare(program, javaTarget, browserJvmTarget, 120_000);
  assert.match(reference.stdout.toString("utf8"), /こんにちは、世界 made/);
  assert.deepEqual(differences, [], subject.stderr);

  const prepared = build({ [name]: readFileSync(path, "utf8") });
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
