// 標準ライブラリの配布サイズを測る。
// java.baseの全体と、プログラムが読み込むクラスだけの場合を、classファイルと変換後のWasmで比べる。
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { parseClass, type ClassFile } from "../src/classfile/parser.ts";
import { Jvm } from "../src/jvm/jvm.ts";
import { openImage } from "../src/jvm/node-image.ts";
import { translateClass } from "../src/translate/class.ts";
import { UnimplementedError } from "../src/translate/method.ts";
import { compileJava } from "./compare/compare.ts";
import { javaBase, jdkClasses, jdkHome } from "./java-base.ts";

const root = new URL("..", import.meta.url).pathname;
const base = javaBase();

export interface Size {
  classes: number;
  raw: number;
  gzip: number;
  brotli: number;
}

/** 1つのファイルにまとめて圧縮したときの大きさ */
function measure(files: Uint8Array[]): Size {
  const all = Buffer.concat(files);
  const params = { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 };
  return { classes: files.length, raw: all.length, gzip: gzipSync(all, { level: 9 }).length, brotli: brotliCompressSync(all, { params }).length };
}

/** プログラムを動かし、読み込んだjava.baseのクラスの名前を返す */
export async function loadedBaseClasses(classPath: string, mainClass: string): Promise<string[]> {
  const loaded = new Set<string>();
  const jvm = new Jvm({
    findClass: (name) => (existsSync(join(classPath, `${name}.class`)) ? readFileSync(join(classPath, `${name}.class`)) : undefined),
    findModuleClass: (module, name) => {
      const file = join(jdkClasses(), module, `${name}.class`);
      if (!existsSync(file)) return undefined;
      if (module === "java.base") loaded.add(name);
      return readFileSync(file);
    },
    jdkImage: openImage(join(jdkHome(), "lib/modules")),
    write: () => {},
  });
  await jvm.runMain(mainClass);
  return [...loaded].sort();
}

const find = (() => {
  const known = new Map<string, ClassFile>();
  return (name: string): ClassFile => {
    let file = known.get(name);
    const path = join(base, `${name}.class`);
    // 実行中に作られるクラスは、ファイルがない
    if (!file && !existsSync(path)) throw new UnimplementedError(`クラス${name}が見つからない`);
    if (!file) known.set(name, (file = parseClass(readFileSync(path))));
    return file;
  };
})();

const sizeOfClasses = (names: string[]) => measure(names.map((name) => readFileSync(join(base, `${name}.class`))));
const sizeOfWasm = (names: string[]) => measure(names.map((name) => translateClass(find(name), find, { moduleName: "java0" }).bytes));

if (import.meta.main) {
  const everything = readdirSync(base, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".class") && name !== "module-info.class")
    .map((name) => name.replace(/\.class$/, ""))
    .sort();
  const work = mkdtempSync(join(tmpdir(), "bjvm-size-"));
  let hello: string[];
  try {
    compileJava([join(root, "test/fixtures/console/HelloWorld.java")], work, [], ["-XDstringConcat=inline"]);
    hello = await loadedBaseClasses(work, "HelloWorld");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const megabytes = (bytes: number) => (bytes / 1e6).toFixed(2);
  console.log("| 対象 | クラスの数 | そのまま (MB) | gzip (MB) | Brotli (MB) |");
  console.log("| --- | --- | --- | --- | --- |");
  for (const [label, names] of [["java.baseの全体", everything], ["HelloWorldが読み込むクラス", hello]] as const) {
    for (const [form, size] of [["classファイル", sizeOfClasses(names)], ["変換後のWasm", sizeOfWasm(names)]] as const) {
      console.log(`| ${label}、${form} | ${size.classes} | ${megabytes(size.raw)} | ${megabytes(size.gzip)} | ${megabytes(size.brotli)} |`);
    }
  }
}
