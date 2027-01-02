// ランダムなプログラムを作り、本物のJava、Node、Chromeで動かす。
// 使い方: npm run random -- [最初の種] [個数]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { buildTestSupport } from "../../test/support/build.ts";
import { hostFile } from "../../src/jvm/node-files.ts";
import { openImage } from "../../src/jvm/node-image.ts";
import { childEnv, compileJava, type Support } from "../compare/compare.ts";
import { jdkClasses, jdkFiles, jdkHome } from "../java-base.ts";
import { serve } from "../serve.ts";
import { executeAll, type Outcome } from "./execute.ts";
import { generateProgram } from "./generate.ts";

export type { Outcome };

const root = new URL("../../", import.meta.url).pathname;

export interface Prepared {
  names: string[];
  /** 自作JVMに渡すclassファイル */
  classes: Record<string, Uint8Array>;
  directory: string;
  support: Support;
  dispose(): void;
}

/** プログラムiは、種seed + iから作る。クラス名には種が入る */
export function prepare(seed: number, count: number): Prepared {
  const sources = Array.from({ length: count }, (_, i) => {
    const name = `Random${seed + i}`;
    return [name, generateProgram(seed + i, name)] as const;
  });
  return build(Object.fromEntries(sources));
}

/** クラス名からソースへの対応を受け取り、コンパイルする */
export function build(sources: Record<string, string>, javacOptions: string[] = []): Prepared {
  const names = Object.keys(sources);
  const directory = mkdtempSync(join(tmpdir(), "bjvm-random-"));
  mkdirSync(join(directory, "classes"));
  const files = names.map((name) => join(directory, `${name}.java`));
  names.forEach((name, i) => writeFileSync(files[i]!, sources[name]!));
  const support = buildTestSupport(directory);
  compileJava(files, join(directory, "classes"), [support.nativeClasses], javacOptions);
  const classes: Record<string, Uint8Array> = {};
  for (const from of [join(directory, "classes"), support.nativeClasses]) {
    for (const file of readdirSync(from)) classes[file.replace(/\.class$/, "")] = readFileSync(join(from, file));
  }
  return { names, classes, directory, support, dispose: () => rmSync(directory, { recursive: true, force: true }) };
}

export function runInJava({ names, directory, support }: Prepared): Outcome[] {
  const [list, result] = [join(directory, "names"), join(directory, "result")];
  writeFileSync(list, names.join("\n"));
  compileJava([join(root, "test/support/RunAll.java")], support.javaClasses);
  execFileSync(
    join(root, ".toolchain/jdk/bin/java"),
    ["-cp", `${support.javaClasses}:${join(directory, "classes")}`, "RunAll", list, result],
    { env: childEnv(), stdio: ["ignore", "inherit", "pipe"] },
  );
  return Array.from(readFileSync(result, "utf8").matchAll(/((?:(?!end ).*\n)*)end (.*)\n/g), ([, stdout, end]) => ({
    stdout: stdout!,
    end: end!,
  }));
}

export const runInNode = ({ names, classes }: Prepared, alwaysDispatch = false): Promise<Outcome[]> =>
  executeAll(
    names,
    classes,
    (module, name) => {
      const file = join(jdkClasses(), module, `${name}.class`);
      return existsSync(file) ? readFileSync(file) : undefined;
    },
    openImage(join(jdkHome(), "lib/modules")),
    Object.fromEntries(jdkFiles().map((path) => [path, hostFile(join(jdkHome(), path))!])),
    alwaysDispatch,
  );

export async function runInChrome({ names, classes }: Prepared): Promise<Outcome[]> {
  const { server, url } = await serve();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    const encoded = Object.entries(classes).map(([name, bytes]) => [name, Buffer.from(bytes).toString("base64")] as const);
    return await page.evaluate(
      ([names, encoded]) =>
        new Promise<Outcome[]>((resolve, reject) => {
          const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
          const worker = new Worker("/tools/random/worker.ts", { type: "module" });
          worker.onerror = (event) => reject(new Error(`Workerのエラー: ${event.message}`));
          worker.onmessage = ({ data }) => resolve(data);
          worker.postMessage({ names, classes: Object.fromEntries(encoded.map(([k, v]) => [k, decode(v)])) });
        }),
      [names, encoded] as const,
    );
  } finally {
    await browser.close();
    server.close();
  }
}

if (import.meta.main) {
  const [seed = 1, count = 1000] = process.argv.slice(2).map(Number);
  const prepared = prepare(seed, count);
  const expected = runInJava(prepared);
  let different = 0;
  for (const [environment, actual] of [
    ["Node", await runInNode(prepared)],
    ["Chrome", await runInChrome(prepared)],
  ] as const) {
    const failed = prepared.names.filter(
      (_, i) => actual[i]?.stdout !== expected[i]?.stdout || actual[i]?.end !== expected[i]?.end,
    );
    different += failed.length;
    console.log(`${environment}: 種${seed}から${count}個のうち、一致${count - failed.length}個、不一致${failed.length}個`);
    for (const name of failed.slice(0, 10)) console.log(`  ${join(prepared.directory, `${name}.java`)}`);
  }
  // 不一致があれば、調べられるようにソースを残す
  if (different === 0) prepared.dispose();
  process.exitCode = different === 0 ? 0 : 1;
}
