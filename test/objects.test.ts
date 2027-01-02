import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseClass, type ClassFile } from "../src/classfile/parser.ts";
import { translateClass } from "../src/translate/class.ts";
import { UnimplementedError } from "../src/translate/method.ts";
import { browserJvmTarget, compare, compileJava, javaTarget, runTarget, type Support } from "../tools/compare/compare.ts";
import { javaBase } from "../tools/java-base.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";
import { buildTestSupport } from "./support/build.ts";
import { DEEP_INHERITANCE } from "./support/generated.ts";

const fixtures = new URL("fixtures/objects/", import.meta.url).pathname;
let classes: string;
let support: Support;

before(() => {
  classes = mkdtempSync(join(tmpdir(), "bjvm-objects-"));
  support = buildTestSupport(classes);
  const packages = new URL("fixtures/packages/", import.meta.url).pathname;
  const sources = [fixtures, packages].flatMap((directory) =>
    readdirSync(directory, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".java"))
      .map((name) => join(directory, name)),
  );
  for (const [name, source] of Object.entries(DEEP_INHERITANCE)) {
    sources.push(join(classes, `${name}.java`));
    writeFileSync(sources.at(-1)!, source);
  }
  compileJava(sources, classes, [support.nativeClasses]);
});
after(() => rmSync(classes, { recursive: true, force: true }));

const program = (mainClass: string) => ({ classPath: classes, mainClass, args: [], support });

async function assertMatches(mainClass: string) {
  const result = await compare(program(mainClass), javaTarget, browserJvmTarget);
  assert.deepEqual(result.differences, [], `${mainClass}: ${result.subject.stderr}`);
  return result.reference;
}

test("フィールド、コンストラクタ、継承、インターフェースが本物と一致する", async () => void (await assertMatches("Objects")));
test("すべての型の配列と多次元配列が本物と一致する", async () => void (await assertMatches("Arrays")));
test("instanceofとキャストが本物と一致する", async () => void (await assertMatches("Casts")));
test("クラスの初期化の順番が本物と一致する", async () => void (await assertMatches("Initialization")));
test("定数のフィールドは、初期化の前から値が入っている", async () => {
  execFileSync(new URL("../.toolchain/jdk/bin/java", import.meta.url).pathname, [
    new URL("support/ConstantFields.java", import.meta.url).pathname, classes,
  ], { stdio: ["ignore", "inherit", "pipe"] });
  await assertMatches("ConstantFields");
});

test("継承が深すぎるクラスは、クラス名つきの未実装になる", async () => {
  await assertMatches("Inheritance62");
  const { problem, stderr } = await runTarget(browserJvmTarget, program("Inheritance63"));
  assert.match(problem ?? "", /^未実装: Inheritance63/, stderr);
  assert.match(stderr, /Inheritance63\$C62の継承が深すぎる/);
});
test("パッケージをまたぐ上書き、橋渡しメソッド、ひし形の継承が本物と一致する", async () => void (await assertMatches("PackagesMain")));

test("java.baseの全クラスを、正しいWasmに変換できる", () => {
  const base = javaBase();
  const files = new Map<string, ClassFile>();
  const find = (name: string) => {
    let file = files.get(name);
    if (!file) {
      const path = join(base, `${name}.class`);
      // 実行時に作られるクラスなど、ファイルのないものがある
      if (!existsSync(path)) throw new UnimplementedError(`クラス${name}が見つからない`);
      files.set(name, (file = parseClass(readFileSync(path))));
    }
    return file;
  };
  const names = readdirSync(base, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".class"));
  assert.ok(names.length > 5000);
  for (const name of names) {
    const file = find(name.slice(0, -".class".length));
    const { bytes } = translateClass(file, find);
    // validateは理由を返さないので、正しくないときだけコンパイルしてエラーを見る
    if (!WebAssembly.validate(bytes)) assert.doesNotThrow(() => new WebAssembly.Module(bytes), name);
  }
});

test("キャスト、配列への代入、範囲外、負の長さの例外が、メッセージまで本物と一致する", async () => {
  const cases = {
    CastFails: "ClassCastException", CastArrayFails: "ClassCastException", CastMixedFails: "ClassCastException",
    StoreFails: "ArrayStoreException", IndexFails: "ArrayIndexOutOfBoundsException",
    NegativeIndexFails: "ArrayIndexOutOfBoundsException", NegativeSizeFails: "NegativeArraySizeException",
  };
  await Promise.all(
    Object.entries(cases).map(async ([name, exception]) => {
      const { uncaught } = await assertMatches(name);
      assert.equal(uncaught[0]?.throwable[0]?.class, `java.lang.${exception}`);
    }),
  );
});

test("オブジェクト、配列、キャスト、クラスの初期化が、Chromeでも本物と一致する", async (t) => {
  const names = ["Objects", "Arrays", "Casts", "Initialization"];
  const source = (name: string) => readFileSync(join(fixtures, `${name}.java`), "utf8");
  const prepared = build(Object.fromEntries(names.map((name) => [name, source(name)])));
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});

test("nullを使うと、どの操作でもNullPointerExceptionになる", async () => {
  // メッセージは次のタスクで合わせるので、ここでは例外の種類だけを比べる
  const names = ["NullGet", "NullPut", "NullCall", "NullInterface", "NullArray", "NullArrayStore", "NullLength", "NullClone"];
  await Promise.all(
    names.map(async (name) => {
      const run = await runTarget(browserJvmTarget, program(name));
      assert.equal(run.uncaught[0]?.throwable[0]?.class, "java.lang.NullPointerException", `${name}: ${run.stderr}`);
      assert.equal(run.stdout.toString(), "");
    }),
  );
});
