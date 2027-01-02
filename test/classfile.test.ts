import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClassFormatError, parseClass, type ClassFile, type VerificationType } from "../src/classfile/parser.ts";

const root = new URL("../", import.meta.url).pathname;

function describe(c: ClassFile): string {
  const typeName = (type: VerificationType) =>
    type.kind === "object"
      ? `L${type.className}`
      : type.kind === "uninitialized"
        ? `new${type.newOffset}`
        : String(["top", "int", "float", "double", "long", "null", "uninitializedThis"].indexOf(type.kind));
  const lines = [
    ["class", `${c.major}.${c.minor}`, c.flags, c.name, c.superName ?? "-", ...c.interfaces].join(" "),
    ...c.fields.map((f) => `field ${f.flags} ${f.name} ${f.descriptor}`),
    ...c.methods.map((m) => {
      const parts: (string | number)[] = ["method", m.flags, m.name, m.descriptor];
      if (m.code) {
        parts.push(m.code.maxStack, m.code.maxLocals, m.code.bytes.length);
        for (const h of m.code.handlers) parts.push(`x${h.start},${h.end},${h.handler},${h.catchType ?? "-"}`);
        for (const f of m.code.frames) {
          parts.push(`@${[f.offset, ...f.locals.map(typeName)].join(",")}|${f.stack.map((t) => `,${typeName(t)}`).join("")}`);
        }
      }
      return parts.join(" ");
    }),
  ];
  return lines.join("\n") + "\n";
}

test("java.baseの全クラスを、標準のClassFile APIと同じ内容に解析できる", () => {
  const work = mkdtempSync(join(tmpdir(), "bjvm-dump-"));
  try {
    execFileSync(join(root, ".toolchain/jdk/bin/java"), [
      join(root, "test/support/DumpClasses.java"), join(work, "classes"), join(work, "text"),
    ], { stdio: ["ignore", "inherit", "pipe"] });
    const binary = readFileSync(join(work, "classes"));
    const expected = readFileSync(join(work, "text"), "utf8").split(/^(?=class )/m);
    let count = 0;
    for (let at = 0; at < binary.length; count++) {
      const length = binary.readUInt32BE(at);
      const parsed = parseClass(binary.subarray(at + 4, at + 4 + length));
      // 差分の表示が巨大にならないように、1クラスずつ比べる
      assert.equal(describe(parsed), expected[count], parsed.name);
      at += 4 + length;
    }
    assert.equal(count, expected.length);
    assert.ok(count > 5000, `${count}クラスしかない`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("壊れたclassファイルと、対応しない版を拒否する", () => {
  const header = (major: number, minor = 0) =>
    Uint8Array.of(0xca, 0xfe, 0xba, 0xbe, minor >> 8, minor & 0xff, 0, major, 0, 1);
  assert.throws(() => parseClass(Uint8Array.of(1, 2, 3, 4)), ClassFormatError);
  assert.throws(() => parseClass(header(69)), ClassFormatError, "途中で終わるファイル");
  assert.throws(() => parseClass(header(70)), /70/);
  assert.throws(() => parseClass(header(69, 0xffff)), /プレビュー/);
  assert.throws(() => parseClass(header(69, 5)), /69\.5/);
});

test("変形UTF-8として正しくない名前を拒否する", () => {
  // 定数プールに文字列が1つだけあるファイル。文字列が正しければ、その後ろで「途中で終わっている」になる
  const parse = (...text: number[]) => () =>
    parseClass(Uint8Array.of(0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 69, 0, 2, 1, 0, text.length, ...text));
  assert.throws(parse(0x41, 0xc0, 0x80, 0xe3, 0x81, 0x82), /途中で終わっている/);
  for (const text of [[0xe3, 0x81], [0xc3], [0xc3, 0x41], [0xe3, 0x81, 0x41], [0x00], [0x80], [0xf0, 0x9f, 0x98, 0x80]]) {
    assert.throws(parse(...text), /変形UTF-8/, text.join(" "));
  }
});
