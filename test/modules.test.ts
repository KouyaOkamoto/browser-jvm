import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget } from "../tools/compare/compare.ts";
import { build, runInChrome, runInJava } from "../tools/random/run.ts";

const fixtures = new URL("fixtures/modules", import.meta.url).pathname;
let work: string;

before(() => {
  work = mkdtempSync(join(tmpdir(), "bjvm-modules-"));
  const sources = readdirSync(fixtures).filter((name) => name.endsWith(".java"));
  compileJava(sources.map((name) => join(fixtures, name)), work);
  const shadow = join(fixtures, "shadow");
  compileJava([join(shadow, "java/util/logging/Shadowed.java")], work, [], ["--patch-module", `java.logging=${shadow}`]);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string): Promise<void> {
  const { differences, subject } = await compare({ classPath: work, mainClass, args: [] }, javaTarget, browserJvmTarget);
  assert.deepEqual(differences, [], subject.stderr);
}

test("String.formatとprintfが、地域ごとの書式まで本物と一致する", () => assertMatches("Formats"));
test("java.base以外のモジュールのクラスが、本物と同じモジュールとクラスローダーに入る", () => assertMatches("OtherModules"));

test("クラスパスが . のときも、作業ディレクトリとクラスの探し方が本物と一致する", async () => {
  const program = { classPath: ".", mainClass: "WorkingDirectory", args: [], cwd: work };
  const { differences, subject } = await compare(program, javaTarget, browserJvmTarget);
  assert.deepEqual(differences, [], subject.stderr);
});

test("クラスパスの外のファイルは、クラスパスの書き方によらず、あるかどうかを正しく答える", async (t) => {
  for (const classPath of [".", "..", "/", work]) {
    // ".." と "/" では、メインクラスを見つけられるように、本当の場所も足す
    const program = { classPath: classPath === work ? work : `${classPath}:${work}`, mainClass: "OutsideFile", args: [], cwd: work };
    const { differences, reference } = await compare(program, javaTarget, browserJvmTarget);
    assert.equal(reference.stdout.toString("utf8"), "true\n");
    assert.deepEqual(differences, [], classPath);
  }
  // Chromeでは、JVMが自分のファイルシステムしか持たない。そこに /etc/passwd はない
  const prepared = build({ OutsideFile: readFileSync(join(fixtures, "OutsideFile.java"), "utf8") });
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), [{ stdout: "false\n", end: "return" }]);
});

test("String.formatとprintfが、Chromeでも本物と一致する", async (t) => {
  const prepared = build({ Formats: readFileSync(join(fixtures, "Formats.java"), "utf8") });
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
