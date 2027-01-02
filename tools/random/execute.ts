// classファイルの集まりを受け取り、プログラムを1つずつ新しいJVMで動かす。
// NodeとChromeのWorkerの両方で使う。
import { createBaseClassCache, JavaThrowable, Jvm } from "../../src/jvm/jvm.ts";
import type { FileSource } from "../../src/jvm/files.ts";
import type { JdkImage } from "../../src/jvm/memory.ts";
import { JAVA_HOME } from "../../src/jvm/system-natives.ts";
import createNatives from "../../test/support/test-output.ts";

export interface Outcome {
  stdout: string;
  /** 正常に終われば "return"、そうでなければ例外の説明 */
  end: string;
}

export async function executeAll(
  names: string[],
  classes: Record<string, Uint8Array>,
  readModuleClass: (module: string, name: string) => Uint8Array | undefined,
  jdkImage: JdkImage,
  /** JDKのディレクトリのファイル。キーは、そこからの相対パス */
  jdkFiles: Record<string, FileSource>,
  alwaysDispatch = false,
): Promise<Outcome[]> {
  const baseClassCache = createBaseClassCache();
  const missing = new Set<string>();
  const findModuleClass = (module: string, name: string) => {
    // JDKのクラスは、必ずパッケージの中にある
    if (!name.includes("/") || missing.has(name)) return undefined;
    const bytes = readModuleClass(module, name);
    if (!bytes) missing.add(name);
    return bytes;
  };
  // 作業ディレクトリは /app で、クラスパスは空なので、クラスはそこから探す
  const files = Object.fromEntries([
    ...Object.entries(classes).map(([name, bytes]) => [`/app/${name}.class`, bytes] as const),
    ...Object.entries(jdkFiles).map(([path, source]) => [`${JAVA_HOME}/${path}`, source] as const),
  ]);
  const outcomes: Outcome[] = [];
  for (const name of names) {
    let stdout = "";
    let end = "return";
    try {
      const natives = createNatives((text) => void (stdout += text));
      const decoder = new TextDecoder();
      const write = (descriptor: number, bytes: Uint8Array) => {
        if (descriptor === 1) stdout += decoder.decode(bytes, { stream: true });
      };
      await new Jvm({ files, findModuleClass, jdkImage, baseClassCache, natives, alwaysDispatch, write }).runMain(name);
    } catch (error) {
      // 自作JVM自身の失敗は、Javaの例外とは違う文字列になるので、必ず不一致になる
      end = error instanceof JavaThrowable ? error.message : `自作JVMの失敗: ${error}`;
    }
    outcomes.push({ stdout, end });
  }
  return outcomes;
}
