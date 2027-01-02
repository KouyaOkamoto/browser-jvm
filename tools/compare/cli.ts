import { mkdtempSync, globSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { browserJvmTarget, compare, compileJava, javaTarget, type Program } from "./compare.ts";

const usage = `使い方:
  npm run compare -- [--subject java] [--timeout ミリ秒] ファイル.java [引数...]
  npm run compare -- [--subject java] [--timeout ミリ秒] -cp ディレクトリ メインクラス [引数...]

終了コード: 0=一致  1=不一致  2=比較できない
--subject java は、自作JVMの代わりに本物のJava 25をもう一度動かす (仕組みの確認用)`;

async function main(argv: string[]): Promise<number> {
  let subject = browserJvmTarget;
  let timeout: number | undefined;
  let classPath: string | undefined;
  while (argv[0]?.startsWith("-")) {
    const [option, value] = argv.splice(0, 2);
    if (option === "--subject" && value === "java") subject = javaTarget;
    else if (option === "--timeout" && Number(value) > 0) timeout = Number(value);
    else if (option === "-cp" && value) classPath = value;
    else throw new Error(`不明な指定: ${option} ${value ?? ""}\n${usage}`);
  }
  const [entry, ...args] = argv;
  if (!entry) throw new Error(usage);

  const compiled = classPath ? undefined : mkdtempSync(join(tmpdir(), "bjvm-classes-"));
  try {
    let program: Program;
    if (classPath) program = { classPath, mainClass: entry, args };
    else {
      if (!entry.endsWith(".java")) throw new Error(usage);
      compileJava([entry], compiled!);
      const [file] = globSync(`**/${basename(entry, ".java")}.class`, { cwd: compiled! });
      if (!file) throw new Error(`${entry} にファイル名と同じ名前のクラスがありません`);
      program = { classPath: compiled!, mainClass: file.slice(0, -".class".length).replaceAll("/", "."), args };
    }
    const result = await compare(program, javaTarget, subject, timeout);
    console.log(`${result.verdict === "match" ? "一致" : "不一致"}: ${program.mainClass} (${javaTarget.name} / ${subject.name})`);
    for (const difference of result.differences) console.log(`  ${difference}`);
    return result.verdict === "match" ? 0 : 1;
  } finally {
    if (compiled) rmSync(compiled, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
