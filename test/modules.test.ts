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
  compileJava(readdirSync(fixtures).map((name) => join(fixtures, name)), work);
});
after(() => rmSync(work, { recursive: true, force: true }));

async function assertMatches(mainClass: string): Promise<void> {
  const { differences, subject } = await compare({ classPath: work, mainClass, args: [] }, javaTarget, browserJvmTarget);
  assert.deepEqual(differences, [], subject.stderr);
}

test("String.formatとprintfが、地域ごとの書式まで本物と一致する", () => assertMatches("Formats"));
test("java.base以外のモジュールのクラスが、本物と同じモジュールとクラスローダーに入る", () => assertMatches("OtherModules"));

test("String.formatとprintfが、Chromeでも本物と一致する", async (t) => {
  const prepared = build({ Formats: readFileSync(join(fixtures, "Formats.java"), "utf8") });
  t.after(prepared.dispose);
  assert.deepEqual(await runInChrome(prepared), runInJava(prepared));
});
