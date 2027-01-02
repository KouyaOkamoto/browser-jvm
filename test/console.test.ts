import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, runTarget } from "../tools/compare/compare.ts";
import { javaBase, jdkClasses } from "../tools/java-base.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";

const fixtures = new URL("fixtures/console", import.meta.url).pathname;
let work: string;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-console-"));
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), work);
});
after(() => rmSync(work, { recursive: true, force: true }));

/** 標準出力、例外、終了コードに加えて、標準エラー出力も1文字ずつ比べる */
async function assertMatches(mainClass: string) {
  const { differences, reference, subject } = await compare({ classPath: work, mainClass, args: [] }, javaTarget, browserJvmTarget);
  assert.deepEqual(differences, [], subject.stderr);
  assert.equal(subject.stderr, reference.stderr);
  return subject;
}

test("無改造のSystem.out.printlnで、日本語を含む文字列が本物と同じに出る", async () => {
  const { stdout, stderr } = await assertMatches("HelloWorld");
  assert.equal(stdout.toString("utf8").split("\n")[0], "Hello, 世界！ こんにちは 😀 é");
  assert.equal(stderr, "標準エラー\n");
});

test("printlnの文字が、本物と同じjava.baseのメソッドを通って出力先に届く", async () => {
  const { stdout } = await assertMatches("PrintPath");
  for (const method of ["sun.nio.cs.StreamEncoder.implFlushBuffer", "java.io.PrintStream.writeln", "java.io.PrintStream.println"]) {
    assert.match(stdout.toString("utf8"), new RegExp(`^java\\.base/${method}\\(`, "m"));
  }
});

test("動かしているjava.baseのclassファイルは、固定した版のJDKのものと1バイトも違わない", (t) => {
  const fresh = mkdtempSync(join(tmpdir(), "bjvm-java-base-"));
  t.after(() => rmSync(fresh, { recursive: true, force: true }));
  const jdk = join(jdkClasses(), "..");
  execFileSync(join(jdk, "bin/jimage"), ["extract", `--dir=${fresh}`, "--include=regex:/java.base/.*\\.class", join(jdk, "lib/modules")]);
  const digest = (directory: string) => {
    const names = readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".class")).sort();
    const hash = createHash("sha256");
    for (const name of names) hash.update(name).update(readFileSync(join(directory, name)));
    return { count: names.length, hash: hash.digest("hex") };
  };
  const used = digest(javaBase());
  assert.ok(used.count > 7000, String(used.count));
  assert.deepEqual(used, digest(join(fresh, "java.base")));
});

test("getStackTraceとprintStackTraceが、行番号とモジュール名まで本物と一致する", async () => void (await assertMatches("StackTraces")));

test("クラスローダーが、初期化せずにクラスを見つける", async () => void (await assertMatches("Loaders")));

test("見つからないクラスの例外と、大きな配列の途中からの書き込みが本物と一致する", async () => void (await assertMatches("MissingClasses")));

test("捕捉されなかった例外の表示が、原因と抑制された例外を含めて本物と一致する", async () => void (await assertMatches("UncaughtChain")));

test("利用者が登録した、捕捉されなかった例外のハンドラを呼ぶ", async () => void (await assertMatches("UncaughtHandler")));

test("スレッドが要るシャットダウンフックは、黙って飛ばさずに未実装で落ちる", async () => {
  const run = await runTarget(browserJvmTarget, { classPath: work, mainClass: "ShutdownHook", args: [] });
  assert.equal(run.stdout.toString("utf8"), "mainの終わり\n");
  assert.equal(run.exitCode, 70);
  assert.equal(run.problem, "未実装: java.lang.Thread.start0");
  // 標準ライブラリの中で落ちても、呼び出し元が分かる
  assert.match(run.stderr, /未実装: java\.lang\.Thread\.start0: /);
  assert.match(run.stderr, /\n\tat java\.base\/java\.lang\.Thread\.start\(Thread\.java:\d+\)\n\tat java\.base\/java\.lang\.ApplicationShutdownHooks\./);
});

test("printlnの出力が、Chromeでも本物と一致する", async (t) => {
  const names = ["HelloWorld"];
  const prepared = build(
    Object.fromEntries(names.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")])),
  );
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});

test("スタックトレースのメソッド名と行番号が、Chromeでも本物と一致する", async (t) => {
  const names = ["StackTraces", "PrintPath"];
  const prepared = build(
    Object.fromEntries(names.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")])),
  );
  t.after(prepared.dispose);
  const actual = await runInChrome(prepared);
  for (const [i, mainClass] of names.entries()) {
    const expected = await runTarget(javaTarget, { classPath: join(prepared.directory, "classes"), mainClass, args: [] });
    assert.deepEqual(actual[i], { stdout: expected.stdout.toString("utf8"), end: "return" });
  }
});
