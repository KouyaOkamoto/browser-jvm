// 自作JVMをNodeで動かす入口。
import { appendFileSync, existsSync, readFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { JavaThrowable, Jvm, UnimplementedCall, type JvmOptions } from "./jvm.ts";
import { hostFile } from "./node-files.ts";
import { openImage } from "./node-image.ts";
import { JAVA_HOME } from "./system-natives.ts";

const EXIT_UNIMPLEMENTED = 70;

const argv = process.argv.slice(2);
let classPath: string | undefined;
let nativesFile: string | undefined;
let jdkDirectory: string | undefined;
let alwaysDispatch = false;
let listsMissingNatives = false;
while (argv[0]?.startsWith("-")) {
  if (argv[0] === "--always-dispatch") {
    alwaysDispatch = true;
    argv.shift();
    continue;
  }
  if (argv[0] === "--missing-natives") {
    listsMissingNatives = true;
    argv.shift();
    continue;
  }
  const [option, value] = argv.splice(0, 2);
  if (option === "-cp") classPath = value;
  else if (option === "--natives") nativesFile = value;
  else if (option === "--jdk") jdkDirectory = value;
  else classPath = undefined;
}
const [mainClass, ...programArguments] = argv;
if (!classPath || !mainClass) {
  console.error("使い方: node src/jvm/main.ts [--always-dispatch] [--missing-natives] [--natives ファイル.ts] [--jdk ディレクトリ] -cp ディレクトリ メインクラス [引数...]");
  process.exit(2);
}

/** 比較コマンドが結果を読み取るための記録 */
function record(line: object): void {
  const file = process.env.BROWSER_JVM_RECORD;
  if (file) appendFileSync(file, JSON.stringify(line) + "\n");
}

let output = "";
function flush(): void {
  const bytes = Buffer.from(output, "utf8");
  for (let at = 0; at < bytes.length; ) at += writeSync(1, bytes, at);
  output = "";
}
function write(text: string): void {
  output += text;
  if (output.length > 65536) flush();
}

function writeBytes(descriptor: number, bytes: Uint8Array): void {
  flush();
  for (let at = 0; at < bytes.length; ) at += writeSync(descriptor, bytes, at);
}

const natives: JvmOptions["natives"] =
  nativesFile && (await import(pathToFileURL(resolve(nativesFile)).href)).default(write);
const jvm = new Jvm({
  natives,
  alwaysDispatch,
  write: writeBytes,
  properties: { "java.class.path": classPath, "user.dir": process.cwd() },
  environment: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
  // 手元のファイルが全部見えるが、書いたものはメモリにだけ残る
  files: {
    "/": hostFile("/")!,
    ...(jdkDirectory && { [`${JAVA_HOME}/conf`]: hostFile(join(jdkDirectory, "conf"))!, [`${JAVA_HOME}/lib`]: hostFile(join(jdkDirectory, "lib"))! }),
  },
  jdkImage: jdkDirectory ? openImage(join(jdkDirectory, "lib/modules")) : undefined,
  findModuleClass: (module, name) => {
    const file = jdkDirectory && join(jdkDirectory, "classes", module, `${name}.class`);
    return file && existsSync(file) ? readFileSync(file) : undefined;
  },
});

let exitCode = 0;
try {
  try {
    await jvm.runMain(mainClass, programArguments);
  } finally {
    if (listsMissingNatives) console.error([...jvm.missingNatives(), ""].join("\n"));
  }
} catch (error) {
  if (error instanceof UnimplementedCall) {
    record({ type: "unimplemented", method: error.method });
    flush();
    console.error([`browser-jvm: ${error.message}`, ...error.trace.map((line) => `\tat ${line}`)].join("\n"));
    process.exit(EXIT_UNIMPLEMENTED);
  }
  // それ以外は自作JVMの不具合なので、終了を記録せずに落ちる
  if (!(error instanceof JavaThrowable)) {
    flush();
    throw error;
  }
  record({
    type: "uncaught",
    thread: "main",
    throwable: error.chain,
  });
  exitCode = 1;
}
flush();
record({ type: "exit", code: exitCode });
process.exit(exitCode);
