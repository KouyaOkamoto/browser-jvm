// まだ実装していないnativeメソッドの一覧を出す。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ACC_NATIVE, parseClass } from "../src/classfile/parser.ts";
import { implementedNatives, PARTIAL_NATIVES } from "../src/jvm/natives.ts";
import { exportName } from "../src/translate/class.ts";
import { javaBase } from "./java-base.ts";

/** java.baseが宣言するすべてのnativeメソッド。"クラス名.メソッド名(引数の型)戻り値の型" の形 */
export function declaredNatives(): string[] {
  const base = javaBase();
  return readdirSync(base, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".class"))
    .flatMap((name) => {
      const { name: className, methods } = parseClass(readFileSync(join(base, name)));
      return methods.filter(({ flags }) => flags & ACC_NATIVE).map((method) => `${className}.${exportName(method)}`);
    })
    .sort();
}

if (import.meta.main) {
  const declared = declaredNatives();
  const implemented = implementedNatives();
  const missing = declared.filter((name) => !implemented.has(name));
  for (const name of missing) console.log(name);
  for (const [name, reason] of Object.entries(PARTIAL_NATIVES)) console.log(`${name}  (一部だけ実装: ${reason})`);
  console.log(
    `java.baseのnativeメソッド${declared.length}個のうち、実装済み${declared.length - missing.length}個` +
      `（うち一部だけ${Object.keys(PARTIAL_NATIVES).length}個）、未実装${missing.length}個`,
  );
}
