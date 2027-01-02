// 固定した版のJDKから、java.baseのclassファイルを取り出す。
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const toolchain = new URL("../.toolchain/", import.meta.url).pathname;

/** 取り出した先のディレクトリを返す。JDKの版が変わると取り出し直す */
export function javaBase(): string {
  const directory = join(toolchain, "jdk", "java.base");
  if (existsSync(directory)) return directory;
  // 同時に動くほかのプロセスに、取り出しの途中を見せない
  const work = mkdtempSync(join(toolchain, "tmp.java-base-"));
  const jimage = join(toolchain, "jdk/bin/jimage");
  execFileSync(jimage, ["extract", `--dir=${work}`, "--include=regex:/java.base/.*\\.class", join(toolchain, "jdk/lib/modules")], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    renameSync(join(work, "java.base"), directory);
  } catch (error) {
    if (!existsSync(directory)) throw error;
  }
  rmSync(work, { recursive: true, force: true });
  return directory;
}
