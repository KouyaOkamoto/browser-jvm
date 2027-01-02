import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, type Target } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";
import { buildTestSupport } from "./support/build.ts";

const fixtures = new URL("fixtures/exceptions", import.meta.url).pathname;
let work: string;
let support: ReturnType<typeof buildTestSupport>;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-exceptions-"));
  support = buildTestSupport(work);
  const sources = readdirSync(fixtures).map((name) => join(fixtures, name));
  compileJava(sources, join(work, "classes"), [support.nativeClasses]);
  // 変数の名前を書いたデバッグ情報の有無で、NullPointerExceptionのメッセージが変わる
  compileJava(sources, join(work, "debug"), [support.nativeClasses], ["-g"]);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string, directory = "classes", target: Target = browserJvmTarget) {
  const program = { classPath: join(work, directory), mainClass, args: [], support };
  const result = await compare(program, javaTarget, target);
  assert.deepEqual(result.differences, [], result.subject.stderr);
  return result;
}

test("throw、catch、finally、try-with-resourcesの流れが本物と一致する", async () => void (await assertMatches("Flow")));
test("振り分け方式で変換しても、例外の流れが本物と一致する", async () => {
  await assertMatches("Flow", "classes", {
    ...browserJvmTarget,
    command: (p, record) => browserJvmTarget.command(p, record).toSpliced(2, 0, "--always-dispatch"),
  });
});
test("JVMが投げる例外のメッセージが、変数の名前の有無によらず本物と一致する", async () => {
  await assertMatches("Messages");
  await assertMatches("Messages", "debug");
});
test("System.arraycopyの結果とメッセージが本物と一致する", async () => void (await assertMatches("ArrayCopies")));
test("初期化に失敗したクラスの例外が本物と一致する", async () => void (await assertMatches("InitializationErrors")));

test("例外の流れ、メッセージ、初期化の失敗が、Chromeでも本物と一致する", async (t) => {
  const names = ["Flow", "Messages", "InitializationErrors"];
  const prepared = build(Object.fromEntries(names.map((name) => [name, readFileSync(join(fixtures, `${name}.java`), "utf8")])));
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});

/** 標準エラー出力の、投げられた例外のスタックトレースの行 */
const traceOf = (stderr: string) => {
  const lines = stderr.split("\n");
  const end = lines.findIndex((line, i) => i > 0 && !line.startsWith("\tat "));
  return lines.slice(1, end);
};

test("捕捉されなかった例外のスタックトレースが、メソッド名と行番号まで本物と一致する", async () => {
  for (const name of ["Uncaught", "UncaughtDivide", "UncaughtCause", "UncaughtSuppressed", "UncaughtInitializer", "UncaughtRethrown"]) {
    const { reference, subject } = await assertMatches(name);
    // クラスの初期化から投げられた例外は、本物でもどのメソッドの中でもない
    assert.equal(traceOf(reference.stderr).length > 0, name !== "UncaughtInitializer");
    assert.deepEqual(traceOf(subject.stderr), traceOf(reference.stderr), name);
  }
});
