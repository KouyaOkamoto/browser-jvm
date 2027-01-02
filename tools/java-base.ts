// 固定した版のJDKから、classファイルを取り出す。
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, relative } from "node:path";

const toolchain = new URL("../.toolchain/", import.meta.url).pathname;

/** 取り出した先のディレクトリを返す。中はモジュールごとに分かれている。JDKの版が変わると取り出し直す */
export function jdkClasses(): string {
  const directory = join(toolchain, "jdk", "classes");
  if (existsSync(directory)) return directory;
  // 同時に動くほかのプロセスに、取り出しの途中を見せない
  const work = mkdtempSync(join(toolchain, "tmp.jdk-classes-"));
  const jimage = join(toolchain, "jdk/bin/jimage");
  execFileSync(jimage, ["extract", `--dir=${work}`, "--include=regex:.*\\.class", join(toolchain, "jdk/lib/modules")], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    renameSync(work, directory);
  } catch (error) {
    if (!existsSync(directory)) throw error;
    rmSync(work, { recursive: true, force: true });
  }
  return directory;
}

/** JDKのディレクトリ。classesとlib/modulesがある */
export function jdkHome(): string {
  jdkClasses();
  return join(toolchain, "jdk");
}

/** Javaのコードが、実行中にファイルとして読むもの。キーはjdkHomeからの相対パス。lib/modulesは別に渡す */
export const jdkFiles = (): string[] =>
  ["conf", "lib"].flatMap((directory) =>
    readdirSync(join(jdkHome(), directory), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !/\.so$|^(?:modules|src\.zip|classlist|jexec|jspawnhelper)$/.test(entry.name))
      .map((entry) => relative(jdkHome(), join(entry.parentPath, entry.name))),
  );

export const javaBase = (): string => join(jdkClasses(), "java.base");
