import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compare, compileJava, javaTarget, browserJvmTarget, runTarget, type Target } from "../tools/compare/compare.ts";

const root = new URL("../", import.meta.url).pathname;
const fixtures = join(root, "test/fixtures/java");
let classes: string;

before(() => {
  classes = mkdtempSync(join(tmpdir(), "bjvm-test-"));
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), classes);
});
after(() => rmSync(classes, { recursive: true, force: true }));

const program = (mainClass: string, ...args: string[]) => ({ classPath: classes, mainClass, args });
const fake = (stdout: string, exitCode: number, records: object[]): Target => ({
  name: "fake",
  requiresExitRecord: true,
  command: () => [
    process.execPath,
    join(root, "test/fixtures/fake-subject.ts"),
    JSON.stringify({ stdout: Buffer.from(stdout).toString("latin1"), exitCode, records }),
  ],
});
const exit = (code: number) => ({ type: "exit", code });
const illegalState = {
  type: "uncaught",
  thread: "main",
  throwable: [
    { class: "java.lang.IllegalStateException", message: '1行目\n2行目 "引用"' },
    { class: "java.lang.ArithmeticException", message: null },
  ],
};

test("本物のJava 25の標準出力、例外、終了コードを取り出せる", async () => {
  const hello = await runTarget(javaTarget, program("Hello", "a", "あ"));
  assert.equal(hello.stdout.toString("utf8"), "こんにちは 🌏 a,あ\n");
  assert.deepEqual([hello.uncaught, hello.exitCode, hello.problem], [[], 0, null]);

  const exited = await runTarget(javaTarget, program("ExitCode", "42"));
  assert.deepEqual([exited.stdout.toString(), exited.uncaught, exited.exitCode], ["before", [], 42]);

  const uncaught = await runTarget(javaTarget, program("Uncaught"));
  assert.deepEqual(uncaught.uncaught, [{ thread: "main", throwable: illegalState.throwable }]);
  assert.equal(uncaught.exitCode, 1);
});

test("クラス初期化の失敗と、別スレッドの例外も取り出せる", async () => {
  const init = await runTarget(javaTarget, program("InitFailure"));
  assert.deepEqual(init.uncaught, [
    {
      thread: "main",
      throwable: [
        { class: "java.lang.ExceptionInInitializerError", message: null },
        { class: "java.lang.NumberFormatException", message: 'For input string: "x"' },
      ],
    },
  ]);
  assert.equal(init.exitCode, 1);

  const thread = await runTarget(javaTarget, program("ThreadUncaught"));
  assert.equal(thread.uncaught[0]?.thread, "worker-1");
  assert.equal(thread.exitCode, 0);
});

test("記録の仕組みが、プログラムから見える状態を変えない", async () => {
  const handler = await runTarget(javaTarget, program("DefaultHandler"));
  assert.equal(handler.stdout.toString(), "null\n");
  const sameName = await runTarget(javaTarget, program("Recorder"));
  assert.equal(sameName.stdout.toString(), "利用者のRecorder\n");
});

test("捕捉済みの例外を表示しただけなら、記録しない", async () => {
  const run = await runTarget(javaTarget, program("PrintedException"));
  assert.deepEqual([run.uncaught, run.exitCode], [[], 1]);
});

test("初期化失敗のメッセージに改行やCaused byが含まれても、原因を取り違えない", async () => {
  const run = await runTarget(javaTarget, program("InitFailureMessage"));
  assert.deepEqual(run.uncaught[0]?.throwable, [
    { class: "java.lang.ExceptionInInitializerError", message: null },
    { class: "java.lang.IllegalStateException", message: "1行目\nCaused by: java.lang.Error: 偽物" },
  ]);
});

test("抑制された例外も比べる", async () => {
  const run = await runTarget(javaTarget, program("Suppressed"));
  assert.deepEqual(run.uncaught[0]?.throwable, [
    {
      class: "java.lang.RuntimeException",
      message: "本体",
      suppressed: [
        [
          { class: "java.lang.IllegalStateException", message: "抑制" },
          { class: "java.lang.ArithmeticException", message: "原因" },
        ],
      ],
    },
  ]);
});

test("互いに参照する例外も、量を増やさずに記録する", async () => {
  const run = await runTarget(javaTarget, program("CircularException"));
  const e = { class: "java.lang.RuntimeException", message: "e" };
  const suppressed = (message: string) => [
    { class: "java.lang.RuntimeException", message },
    { ...e, repeated: true },
  ];
  assert.deepEqual(run.uncaught[0]?.throwable, [{ ...e, suppressed: [suppressed("s0"), suppressed("s1")] }]);

  const silent = await compare(program("CircularException"), javaTarget, fake("", 1, [exit(1)]));
  assert.equal(silent.verdict, "mismatch");
});

test("例外を記録できなければ、一致にせず比較できないエラーにする。利用者のハンドラは呼ぶ", async () => {
  const p = program("MessageThrows");
  const run = await runTarget(javaTarget, p);
  assert.equal(run.stdout.toString(), "handler MessageThrows$Broken\n");
  assert.match(run.problem ?? "", /記録に失敗/);
  await assert.rejects(compare(p, javaTarget, javaTarget), /記録に失敗/);
});

test("printStackTraceを上書きした例外で初期化に失敗しても記録する", async () => {
  const run = await runTarget(javaTarget, program("InitOverride"));
  assert.deepEqual(run.uncaught, [
    { thread: "main", throwable: [{ class: "InitOverride$Broken", message: "o" }] },
  ]);
  assert.equal((await compare(program("InitOverride"), javaTarget, fake("", 1, [exit(1)]))).verdict, "mismatch");
});

test("mainが失敗したのに例外の記録がなければ、比較できないエラーにする", async () => {
  await assert.rejects(
    compare(program("InitOverrideSilent"), javaTarget, fake("", 1, [exit(1)])),
    /記録/,
  );
});

test("メモリを使い切って失敗しても、誤って一致にしない", async () => {
  const smallHeap: Target = {
    ...javaTarget,
    command: (p, recordPath) => javaTarget.command(p, recordPath).toSpliced(1, 0, "-Xmx40m"),
  };
  for (const mainClass of ["OutOfMemory", "OutOfMemory$AtInit"]) {
    const verdict = await compare(program(mainClass), smallHeap, fake("", 1, [exit(1)])).then(
      (result) => result.verdict,
      (error) => String(error),
    );
    assert.match(verdict, /mismatch|記録/, mainClass);
  }
});

test("起動の失敗に似たメッセージを出すだけのプログラムは、比較できる", async () => {
  const p = program("LauncherLikeMessage");
  assert.equal((await compare(p, javaTarget, fake("", 1, [exit(1)]))).verdict, "match");
});

test("複数のスレッドが例外を投げる順番の違いは、不一致にしない", async () => {
  const uncaught = (id: number) => ({
    type: "uncaught",
    thread: `worker-${id}`,
    throwable: [{ class: "java.lang.RuntimeException", message: `worker ${id}` }],
  });
  const subject = (ids: number[]) => fake("", 0, [...ids.map(uncaught), exit(0)]);
  const p = program("ManyUncaught");
  assert.equal((await compare(p, javaTarget, subject([0, 1, 2, 3, 4, 5, 6, 7]))).verdict, "match");
  assert.equal((await compare(p, javaTarget, subject([7, 6, 5, 4, 3, 2, 1, 0]))).verdict, "match");
  assert.equal((await compare(p, javaTarget, subject([0, 1, 2, 3, 4, 5, 6]))).verdict, "mismatch");
  assert.equal((await compare(p, javaTarget, subject([0, 1, 2, 3, 4, 5, 6, 6]))).verdict, "mismatch");
});

test("同じJava 25同士なら、すべてのプログラムが一致する", async () => {
  for (const p of [
    program("Hello", "x"),
    program("ExitCode", "3"),
    program("Uncaught"),
    program("InitFailure"),
    program("ThreadUncaught"),
    program("InstanceMain"),
  ]) {
    const result = await compare(p, javaTarget, javaTarget);
    assert.equal(result.verdict, "match", `${p.mainClass}: ${result.differences}`);
  }
});

test("正しい結果を返す別の実装とは一致する", async () => {
  const result = await compare(program("Uncaught"), javaTarget, fake("before\n", 1, [illegalState, exit(1)]));
  assert.deepEqual([result.verdict, result.differences], ["match", []]);
});

test("標準出力、例外、終了コードの1つだけが違っても検出する", async () => {
  const cases: [Target, RegExp][] = [
    [fake("before", 1, [illegalState, exit(1)]), /^標準出力/],
    [fake("before\n", 2, [illegalState, exit(2)]), /^終了コード/],
    [fake("before\n", 1, [exit(1)]), /^例外/],
    [fake("before\n", 1, [{ ...illegalState, throwable: illegalState.throwable.slice(0, 1) }, exit(1)]), /^例外/],
    [
      fake("before\n", 1, [
        { ...illegalState, throwable: [{ ...illegalState.throwable[0], message: "x" }, illegalState.throwable[1]] },
        exit(1),
      ]),
      /^例外/,
    ],
  ];
  for (const [subject, expected] of cases) {
    const result = await compare(program("Uncaught"), javaTarget, subject);
    assert.equal(result.verdict, "mismatch");
    assert.equal(result.differences.length, 1, String(result.differences));
    assert.match(result.differences[0]!, expected);
  }
});

test("実行対象が異常終了したら、出力が偶然同じでも一致にしない", async () => {
  const p = program("ExitCode", "1");
  assert.equal((await compare(p, javaTarget, fake("before", 1, [exit(1)]))).verdict, "match");
  assert.equal((await compare(p, javaTarget, fake("before", 1, []))).verdict, "mismatch");
  const unimplemented = [{ type: "unimplemented", method: "X.y()V" }, exit(1)];
  assert.equal((await compare(p, javaTarget, fake("before", 1, unimplemented))).verdict, "mismatch");
});

test("自作JVMは、未実装のメソッド名と専用の終了コードで落ちる", async () => {
  const run = await runTarget(browserJvmTarget, program("MissingNative"));
  assert.equal(run.exitCode, 70);
  assert.equal(run.problem, "未実装: MissingNative.missing");
  assert.match(run.stderr, /未実装: MissingNative\.missing/);
  assert.equal((await compare(program("MissingNative"), javaTarget, browserJvmTarget)).verdict, "mismatch");
});

test("本物のJavaが起動できないときは、不一致ではなくエラーにする", async () => {
  await assert.rejects(compare(program("NoSuchClass"), javaTarget, javaTarget), /NoSuchClass/);
});

test("終わらないプログラムは時間切れのエラーにする", async () => {
  await assert.rejects(compare(program("Sleep"), javaTarget, javaTarget, 1500), /時間切れ/);
});

test("1コマンドで比較でき、結果が終了コードに出る", () => {
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [join(root, "tools/compare/cli.ts"), ...args], { encoding: "utf8" });

  const same = cli("--subject", "java", join(fixtures, "Hello.java"), "引数");
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.match(same.stdout, /^一致: Hello/);

  const differs = cli("-cp", classes, "MissingNative");
  assert.equal(differs.status, 1, differs.stdout + differs.stderr);
  assert.match(differs.stdout, /^不一致: MissingNative/);
  assert.match(differs.stdout, /未実装: MissingNative\.missing/);

  assert.equal(cli("-cp", classes, "NoSuchClass").status, 2);
  assert.equal(cli().status, 2);
});
