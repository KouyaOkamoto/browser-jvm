// classファイルの集まりを受け取り、プログラムを1つずつ新しいJVMで動かす。
// NodeとChromeのWorkerの両方で使う。
import { JavaThrowable, Jvm } from "../../src/jvm/jvm.ts";
import createNatives from "../../test/support/test-output.ts";

export interface Outcome {
  stdout: string;
  /** 正常に終われば "return"、そうでなければ例外の説明 */
  end: string;
}

export async function executeAll(names: string[], classes: Record<string, Uint8Array>, alwaysDispatch = false): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const name of names) {
    let stdout = "";
    let end = "return";
    try {
      const natives = createNatives((text) => void (stdout += text));
      await new Jvm({ findClass: (className) => classes[className], natives, alwaysDispatch }).runMain(name);
    } catch (error) {
      // 自作JVM自身の失敗は、Javaの例外とは違う文字列になるので、必ず不一致になる
      end = error instanceof JavaThrowable ? error.message : `自作JVMの失敗: ${error}`;
    }
    outcomes.push({ stdout, end });
  }
  return outcomes;
}
