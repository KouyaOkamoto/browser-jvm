import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, runTarget, type Target } from "../tools/compare/compare.ts";
import { buildTestSupport } from "./support/build.ts";
import { MANY_BRANCHES, WIDE_OVERFLOWS } from "./support/generated.ts";

const root = new URL("../", import.meta.url).pathname;
const fixtures = join(root, "test/fixtures/calc");
let classes: string;
let support: Awaited<ReturnType<typeof buildTestSupport>>;

before(() => {
  classes = mkdtempSync(join(tmpdir(), "bjvm-calc-"));
  support = buildTestSupport(classes);
  const generated = Object.entries({ ...WIDE_OVERFLOWS, ...MANY_BRANCHES }).map(([name, source]) => {
    writeFileSync(join(classes, `${name}.java`), source);
    return join(classes, `${name}.java`);
  });
  const sources = readdirSync(fixtures).map((name) => join(fixtures, name));
  compileJava([...sources, ...generated], classes, [support.nativeClasses]);
});
after(() => rmSync(classes, { recursive: true, force: true }));

const program = (mainClass: string) => ({ classPath: classes, mainClass, args: [], support });

async function assertMatches(mainClass: string) {
  const result = await compare(program(mainClass), javaTarget, browserJvmTarget);
  assert.deepEqual(result.differences, [], result.subject.stderr);
  return result.reference;
}

test("4つの数値型の演算、比較、型変換が、境界値のすべての組み合わせで本物と一致する", async () => {
  const { stdout } = await assertMatches("Boundaries");
  assert.ok(stdout.toString().split("\n").length === 29_487);
});

test("分岐、ループ、switch、再帰、staticメソッド呼び出しが本物と一致する", async () => {
  await assertMatches("ControlFlow");
});

test("整数のゼロ除算は、本物と同じ例外になる", async () => {
  for (const name of ["DivideInt", "RemainderInt", "DivideLong", "RemainderLong"]) {
    const { uncaught } = await assertMatches(name);
    assert.deepEqual(uncaught[0]?.throwable, [{ class: "java.lang.ArithmeticException", message: "/ by zero" }]);
  }
});

test("終わらない再帰は、1段の大きさによらずStackOverflowErrorになる", async () => {
  for (const name of ["Overflow", "OverflowLarge", "OverflowMutual", "OverflowHot"]) {
    const { uncaught } = await assertMatches(name);
    assert.equal(uncaught[0]?.throwable[0]?.class, "java.lang.StackOverflowError");
  }
});

test("未実装の機能は、メソッド名つきのエラーで落ちる", async () => {
  const cases = {
    UsesLibrary: ["java.lang.Math.max", "int 1\n"],
    UsesNative: ["UsesNative.missing", ""],
    UsesArray: ["UsesArray.length", "int 2\n"],
    UsesInitializer: ["UsesInitializer.<clinit>", ""],
    UsesCatch: ["UsesCatch.caught", ""],
    UsesArguments: ["UsesArguments.main", ""],
    DirectInterface: ["WithDefault.<clinit>", ""],
    IndirectInterface: ["WithDefault.<clinit>", ""],
    ParentInterface: ["WithDefault.<clinit>", ""],
  };
  for (const [name, [method, stdout]] of Object.entries(cases)) {
    const run = await runTarget(browserJvmTarget, program(name));
    assert.deepEqual([run.problem, run.exitCode, run.stdout.toString()], [`未実装: ${method}`, 70, stdout], run.stderr);
  }
});

test("構造化できない制御フローも、本物と一致する", async () => {
  // javacは作らない形なので、ClassFile APIで直接classファイルを作る
  execFileSync(join(root, ".toolchain/jdk/bin/java"), [
    "-cp", support.nativeClasses, join(root, "test/support/Irreducible.java"), join(classes, "IrreducibleLoop.class"),
  ], { stdio: ["ignore", "inherit", "pipe"] });
  await assertMatches("IrreducibleLoop");
});

test("制御フローを振り分け方式で変換しても、本物と一致する", async () => {
  const dispatching: Target = {
    ...browserJvmTarget,
    command: (p, recordPath) => browserJvmTarget.command(p, recordPath).toSpliced(2, 0, "--always-dispatch"),
  };
  for (const name of ["ControlFlow", "Boundaries"]) {
    const result = await compare(program(name), javaTarget, dispatching);
    assert.deepEqual(result.differences, [], result.subject.stderr);
  }
});

test("変数の多い再帰も、StackOverflowErrorになる", async () => {
  await Promise.all(
    Object.keys(WIDE_OVERFLOWS).map(async (name) => {
      const run = await runTarget(browserJvmTarget, program(name));
      assert.equal(run.uncaught[0]?.throwable[0]?.class, "java.lang.StackOverflowError", `${name}: ${run.stderr}`);
    }),
  );
});

test("mainの引数と、初期化されないインターフェースを正しく扱う", async () => {
  for (const name of ["Arguments", "UninitializedInterface", "InterfaceMain"]) await assertMatches(name);
});

test("longからfloatへの変換は、1回で丸める", async () => {
  await assertMatches("Rounding");
});

test("分岐がとても多いメソッドも変換できる", async () => {
  await assertMatches("ManyBranches");
});

test("スタックを入れ替える命令が、すべての型の組み合わせで本物と一致する", async () => {
  // javacがほとんど使わない命令なので、ClassFile APIで直接classファイルを作る
  execFileSync(join(root, ".toolchain/jdk/bin/java"), [
    "-cp", support.nativeClasses, join(root, "test/support/StackOperations.java"), classes,
  ], { stdio: ["ignore", "inherit", "pipe"] });
  await assertMatches("StackOperations");
  const { problem } = await runTarget(browserJvmTarget, program("DeepStack"));
  assert.equal(problem, "未実装: DeepStack.main");
});
