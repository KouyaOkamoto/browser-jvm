// 同じclassを2つの実行対象で動かし、標準出力、捕捉されなかった例外、終了コードを比べる。
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { jdkHome } from "../java-base.ts";

const root = new URL("../../", import.meta.url).pathname;
const jdk = (tool: string) => join(root, ".toolchain/jdk/bin", tool);

export interface Program {
  /** 作業ディレクトリ。省くと、比較する側と同じ */
  cwd?: string;
  classPath: string;
  mainClass: string;
  args: string[];
  support?: Support;
}

/** nativeメソッドを持つテスト用のクラス。本物のJavaと自作JVMで、実装だけが違う */
export interface Support {
  /** nativeメソッドとして宣言したclassファイルのディレクトリ */
  nativeClasses: string;
  /** 同じクラスをJavaで実装したclassファイルのディレクトリ */
  javaClasses: string;
  /** nativeメソッドを実装したTypeScriptのファイル */
  natives: string;
}

export interface Uncaught {
  thread: string;
  /** 先頭が投げられた例外、以降はその原因 */
  throwable: Throwable[];
}

export interface Throwable {
  class: string;
  message: string | null;
  /** addSuppressedで付けた例外。なければ省く */
  suppressed?: Throwable[][];
  /** 同じ例外をすでに書いた印。なければ省く */
  repeated?: true;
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
    // JVM自身のログが標準出力に混ざらないようにする
    "-Xlog:disable",
    "-Duser.language=en",
    "-Dstdout.encoding=UTF-8",
    "-Dstderr.encoding=UTF-8",
    "-cp",
    program.support ? `${program.support.javaClasses}:${program.classPath}` : program.classPath,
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
    "--jdk",
    jdkHome(),
    ...(program.support ? ["--natives", program.support.natives] : []),
    "-cp",
    program.support ? `${program.support.nativeClasses}:${program.classPath}` : program.classPath,
    program.mainClass,
    ...program.args,
  ],
};

// 利用者の環境のJAVA_TOOL_OPTIONSなどが結果に混ざらないように、必要な変数だけを渡す
export const childEnv = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  LANG: "C.UTF-8",
  TZ: "UTC",
  ...extra,
});

export function compileJava(sources: string[], outDir: string, classPath: string[] = [], extra: string[] = []): void {
  const options = ["--release", "25", "-encoding", "UTF-8", "-cp", classPath.join(":"), "-d", outDir, ...extra];
  execFileSync(jdk("javac"), [...options, ...sources], {
    env: childEnv(),
    stdio: ["ignore", "inherit", "inherit"],
  });
}

let cachedRecorderJar: string | undefined;
function recorderJar(): string {
  if (cachedRecorderJar) return cachedRecorderJar;
  const source = join(root, "tools/compare/agent/browserjvm/compare/Recorder.java");
  const hash = createHash("sha256").update(readFileSync(source)).digest("hex").slice(0, 16);
  const jar = join(root, "build", `recorder-${hash}.jar`);
  if (!existsSync(jar)) {
    mkdirSync(join(root, "build"), { recursive: true });
    const work = mkdtempSync(join(root, "build/recorder-"));
    compileJava([source], join(work, "classes"));
    // java.baseの中から呼べるように、ブートクラスローダーにも置く
    writeFileSync(
      join(work, "manifest"),
      `Premain-Class: browserjvm.compare.Recorder\nBoot-Class-Path: ${basename(jar)}\nCan-Retransform-Classes: true\n`,
    );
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
      cwd: program.cwd,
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
    else if (records.some((r) => r.type === "recordFailed")) run.problem = "捕捉されなかった例外の記録に失敗";
    else if (unimplemented) run.problem = `未実装: ${unimplemented.method}`;
    else if (target.requiresExitRecord) {
      if (!records.some((r) => r.type === "exit" && r.code === code)) {
        run.problem = `内部エラーで終了 (終了コード${code})`;
      }
    } else run.problem = javaProblem(run, new Set(records.map((r) => r.type)));
    return run;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** 本物のJavaの結果を基準にできない理由 */
function javaProblem(run: Run, recorded: Set<string>): string | null {
  if (recorded.has("launcherFailed")) return /^Error: .*$/m.exec(run.stderr)?.[0] ?? "javaコマンドの起動に失敗";
  // 0以外で終わるのは、mainが失敗したときか、exitかhaltが呼ばれたときだけ。どちらの記録もなければ漏れている
  if (run.exitCode !== 0 && !recorded.has("mainUncaught") && !recorded.has("exitRequested")) {
    return `終了コード${run.exitCode}の理由の記録がない`;
  }
  return null;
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
  // 別々のスレッドの例外が記録される順番は決まっていないので、並べ替えてから比べる
  const [expectedUncaught, actualUncaught] = [expected, actual].map((run) =>
    `[${run.uncaught.map((uncaught) => canonical(uncaught)).sort()}]`,
  );
  if (expectedUncaught !== actualUncaught) differences.push(`例外: 期待 ${expectedUncaught} / 実際 ${actualUncaught}`);
  if (expected.exitCode !== actual.exitCode) {
    differences.push(`終了コード: 期待 ${expected.exitCode} / 実際 ${actual.exitCode}`);
  }
  return { verdict: differences.length === 0 ? "match" : "mismatch", differences, reference: expected, subject: actual };
}

/** キーの順番に左右されない文字列にする */
function canonical({ thread, throwable }: Uncaught): string {
  const normalize = (chain: Throwable[]): object[] =>
    chain.map((t) => ({
      class: t.class,
      message: t.message,
      ...(t.suppressed?.length ? { suppressed: t.suppressed.map(normalize) } : {}),
      ...(t.repeated ? { repeated: true } : {}),
    }));
  return JSON.stringify({ thread, throwable: normalize(throwable) });
}

function describeStdout(expected: Buffer, actual: Buffer): string {
  let at = 0;
  while (at < expected.length && at < actual.length && expected[at] === actual[at]) at++;
  const around = (bytes: Buffer) => JSON.stringify(bytes.subarray(Math.max(0, at - 20), at + 40).toString("utf8"));
  return `標準出力: ${at}バイト目から違う。期待 ${around(expected)} / 実際 ${around(actual)}`;
}
