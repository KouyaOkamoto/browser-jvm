import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { compileJava, type Support } from "../../tools/compare/compare.ts";

const root = new URL("../../", import.meta.url).pathname;

/** TestOutputを、自作JVM用のnative版と本物のJava用の実装の2通りでコンパイルする */
export function buildTestSupport(work: string): Support {
  const nativeClasses = join(work, "support-native");
  const javaClasses = join(work, "support-java");
  for (const [source, out] of [["native", nativeClasses], ["java", javaClasses]] as const) {
    mkdirSync(out, { recursive: true });
    compileJava([join(root, "test/support", source, "TestOutput.java")], out);
  }
  return { nativeClasses, javaClasses, natives: join(root, "test/support/test-output.ts") };
}
