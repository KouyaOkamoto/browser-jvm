import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, runTarget } from "../tools/compare/compare.ts";
import { parseClass } from "../src/classfile/parser.ts";
import { translateClass } from "../src/translate/class.ts";
import { buildTestSupport } from "./support/build.ts";

const root = new URL("../", import.meta.url).pathname;
const fixtures = join(root, "test/fixtures/calc");
let classes: string;
let support: Awaited<ReturnType<typeof buildTestSupport>>;

before(() => {
  classes = mkdtempSync(join(tmpdir(), "bjvm-calc-"));
  support = buildTestSupport(classes);
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), classes, [support.nativeClasses]);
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
  assert.ok(stdout.toString().split("\n").length > 30_000);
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
  for (const name of ["Overflow", "OverflowLarge", "OverflowMutual"]) {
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

test("2通りの制御フローの変換は、どちらも正しいWasmを作る", () => {
  for (const name of readdirSync(classes).filter((name) => name.endsWith(".class"))) {
    const classFile = parseClass(readFileSync(join(classes, name)));
    for (const alwaysDispatch of [false, true]) {
      assert.ok(WebAssembly.validate(translateClass(classFile, { alwaysDispatch }).bytes), `${name} ${alwaysDispatch}`);
    }
  }
});
