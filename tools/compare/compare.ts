// 同じclassを2つの実行対象で動かし、標準出力、捕捉されなかった例外、終了コードを比べる。
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const jdk = (tool: string) => join(root, ".toolchain/jdk/bin", tool);

export interface Program {
  classPath: string;
  mainClass: string;
  args: string[];
}

export interface Uncaught {
  thread: string;
  /** 先頭が投げられた例外、以降はその原因 */
  throwable: { class: string; message: string | null }[];
}

export interface Run {
  stdout: Buffer;
  stderr: string;
  uncaught: Uncaught[];
  exitCode: number | null;
  /** Javaプログラムの結果とは呼べない終わり方をした理由。正常ならnull */
  problem: string | null;
}

export interface Target {
  name: string;
  /** 自分で終了を記録する対象か。記録がなければ、実行対象そのものの異常終了とみなす */
  requiresExitRecord: boolean;
  command(program: Program, recordPath: string): string[];
}

export interface Comparison {
  verdict: "match" | "mismatch";
  differences: string[];
  reference: Run;
  subject: Run;
}

export const javaTarget: Target = {
  name: "Java 25",
  requiresExitRecord: false,
  command: (program, recordPath) => [
    jdk("java"),
    `-javaagent:${recorderJar()}=${recordPath}`,
    "-Duser.language=en",
    "-Dstdout.encoding=UTF-8",
    "-Dstderr.encoding=UTF-8",
    "-cp",
    program.classPath,
    program.mainClass,
    ...program.args,
  ],
};

export const browserJvmTarget: Target = {
  name: "自作JVM",
  requiresExitRecord: true,
  command: (program) => [
    process.execPath,
    join(root, "src/jvm/main.ts"),
    "-cp",
    program.classPath,
    program.mainClass,
    ...program.args,
  ],
};

// 利用者の環境のJAVA_TOOL_OPTIONSなどが結果に混ざらないように、必要な変数だけを渡す
const childEnv = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  LANG: "C.UTF-8",
  TZ: "UTC",
  ...extra,
});

export function compileJava(sources: string[], outDir: string): void {
  execFileSync(jdk("javac"), ["--release", "25", "-encoding", "UTF-8", "-d", outDir, ...sources], {
    env: childEnv(),
    stdio: ["ignore", "inherit", "inherit"],
  });
}

let cachedRecorderJar: string | undefined;
function recorderJar(): string {
  if (cachedRecorderJar) return cachedRecorderJar;
  const source = join(root, "tools/compare/Recorder.java");
  const hash = createHash("sha256").update(readFileSync(source)).digest("hex").slice(0, 16);
  const jar = join(root, "build", `recorder-${hash}.jar`);
  if (!existsSync(jar)) {
    mkdirSync(join(root, "build"), { recursive: true });
    const work = mkdtempSync(join(root, "build/recorder-"));
    compileJava([source], join(work, "classes"));
    writeFileSync(join(work, "manifest"), "Premain-Class: Recorder\n");
    execFileSync(jdk("jar"), ["cfm", join(work, "out.jar"), join(work, "manifest"), "-C", join(work, "classes"), "."], {
      env: childEnv(),
    });
    renameSync(join(work, "out.jar"), jar);
    rmSync(work, { recursive: true });
  }
  return (cachedRecorderJar = jar);
}

export async function runTarget(target: Target, program: Program, timeoutMs = 30_000): Promise<Run> {
  const work = mkdtempSync(join(tmpdir(), "bjvm-run-"));
  try {
    const recordPath = join(work, "record.jsonl");
    const [file, ...args] = target.command(program, recordPath);
    const child = spawn(file!, args, {
      env: childEnv({ BROWSER_JVM_RECORD: recordPath }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    const { code, signal } = await new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code, signal) => resolve({ code, signal }));
    }).finally(() => clearTimeout(timer));

    const records: any[] = existsSync(recordPath)
      ? readFileSync(recordPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
      : [];
    const run: Run = {
      stdout: Buffer.concat(stdout),
      stderr: Buffer.concat(stderr).toString("utf8"),
      uncaught: records
        .filter((r) => r.type === "uncaught")
        .map(({ thread, throwable }) => ({ thread, throwable })),
      exitCode: code,
      problem: null,
    };
    const unimplemented = records.find((r) => r.type === "unimplemented");
    if (timedOut) run.problem = `時間切れ (${timeoutMs}ミリ秒)`;
    else if (signal) run.problem = `シグナル${signal}で終了`;
    else if (unimplemented) run.problem = `未実装: ${unimplemented.method}`;
    else if (target.requiresExitRecord) {
      if (!records.some((r) => r.type === "exit" && r.code === code)) {
        run.problem = `内部エラーで終了 (終了コード${code})`;
      }
    } else {
      run.problem = launcherError(run);
      if (code === 1 && run.uncaught.length === 0) run.uncaught = uncaughtBeforeMain(run.stderr);
    }
    return run;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** mainを呼ぶ前にjavaコマンド自身が失敗したときのメッセージ */
function launcherError(run: Run): string | null {
  if (run.exitCode !== 1 || run.uncaught.length > 0 || run.stdout.length > 0) return null;
  return (
    /^Error: (?:Could not find or load main class|LinkageError occurred while loading main class|Main method|Unable to initialize main class|Non-static main).*$/m.exec(
      run.stderr,
    )?.[0] ?? null
  );
}

/**
 * メインクラスの初期化に失敗した例外は、ハンドラを通らずjavaコマンドが直接標準エラーに出す。
 * この場合だけ、printStackTraceの書式から読み取る。
 */
function uncaughtBeforeMain(stderr: string): Uncaught[] {
  const header = 'Exception in thread "main" ';
  const start = stderr.lastIndexOf(header);
  if (start < 0) return [];
  const sections = stderr.slice(start + header.length).split(/^Caused by: /m);
  const throwable = sections.map((section) => {
    const description = section.split(/\n(?=\t(?:at |\.\.\. ))/)[0]!.replace(/\n$/, "");
    const colon = description.indexOf(": ");
    return colon < 0
      ? { class: description, message: null }
      : { class: description.slice(0, colon), message: description.slice(colon + 2) };
  });
  return [{ thread: "main", throwable }];
}

export async function compare(
  program: Program,
  reference: Target,
  subject: Target,
  timeoutMs?: number,
): Promise<Comparison> {
  const expected = await runTarget(reference, program, timeoutMs);
  if (expected.problem) throw new Error(`${reference.name}で実行できません: ${expected.problem}`);
  const actual = await runTarget(subject, program, timeoutMs);

  const differences: string[] = [];
  if (actual.problem) differences.push(actual.problem);
  if (!expected.stdout.equals(actual.stdout)) differences.push(describeStdout(expected.stdout, actual.stdout));
  const [expectedUncaught, actualUncaught] = [expected, actual].map((run) => JSON.stringify(run.uncaught));
  if (expectedUncaught !== actualUncaught) differences.push(`例外: 期待 ${expectedUncaught} / 実際 ${actualUncaught}`);
  if (expected.exitCode !== actual.exitCode) {
    differences.push(`終了コード: 期待 ${expected.exitCode} / 実際 ${actual.exitCode}`);
  }
  return { verdict: differences.length === 0 ? "match" : "mismatch", differences, reference: expected, subject: actual };
}

function describeStdout(expected: Buffer, actual: Buffer): string {
  let at = 0;
  while (at < expected.length && at < actual.length && expected[at] === actual[at]) at++;
  const around = (bytes: Buffer) => JSON.stringify(bytes.subarray(Math.max(0, at - 20), at + 40).toString("utf8"));
  return `標準出力: ${at}バイト目から違う。期待 ${around(expected)} / 実際 ${around(actual)}`;
}
