import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { implementedNatives, PARTIAL_NATIVES } from "../src/jvm/natives.ts";
import { compileJava } from "../tools/compare/compare.ts";
import { javaBase } from "../tools/java-base.ts";
import { declaredNatives } from "../tools/natives.ts";

const root = new URL("..", import.meta.url).pathname;
const node = (...args: string[]) => spawnSync(process.execPath, [join(root, args[0]!), ...args.slice(1)], { encoding: "utf8" });

test("実装したnativeメソッドは、すべてjava.baseが宣言している", () => {
  const declared = new Set(declaredNatives());
  assert.deepEqual([...implementedNatives()].filter((name) => !declared.has(name)), []);
  assert.deepEqual(Object.keys(PARTIAL_NATIVES).filter((name) => !implementedNatives().has(name)), []);
});

test("未実装nativeの一覧と数を、1コマンドで出力できる", () => {
  const run = node("tools/natives.ts");
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.trimEnd().split("\n");
  const [declared, implemented, partial, missing] = lines.pop()!.match(/\d+/g)!.map(Number);
  assert.equal(declared, declaredNatives().length);
  assert.equal(implemented! + missing!, declared);
  const isPartial = (line: string) => line.includes("一部だけ実装");
  assert.equal(lines.filter(isPartial).length, partial);
  assert.equal(lines.filter((line) => !isPartial(line)).length, missing);
  assert.ok(lines.includes("java/lang/ProcessHandleImpl.initNative()V"));
  assert.ok(!lines.includes("java/lang/System.arraycopy(Ljava/lang/Object;ILjava/lang/Object;II)V"));
});

test("プログラムが読み込んだクラスのうち、未実装のnativeだけを出力できる", (t) => {
  const work = mkdtempSync(join(tmpdir(), "bjvm-natives-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  compileJava([join(root, "test/fixtures/natives/OwnNative.java")], work);
  const run = node("src/jvm/main.ts", "--missing-natives", "--java-base", javaBase(), "-cp", work, "OwnNative");
  const lines = run.stderr.trimEnd().split("\n");
  assert.equal(run.stdout, "動いた\n");
  assert.ok(lines.includes("OwnNative.missing(I)J"), run.stderr);
  assert.ok(lines.some((line) => line.startsWith("java/lang/")));
  assert.ok(!lines.some((line) => line.startsWith("java/lang/ProcessHandleImpl.")), "読み込んでいないクラスは出さない");
});
