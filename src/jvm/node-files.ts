// 手元のファイルを、JVMのメモリ上のファイルシステムに見せる。読むだけで、手元のファイルには書かない。
import { lstatSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import type { FileSource } from "./files.ts";
import { openImage } from "./node-image.ts";

/** ディレクトリの一覧も、ファイルの中身も、使うときに読む */
export function hostFile(path: string): FileSource | undefined {
  const status = lstatSync(path, { throwIfNoEntry: false });
  if (status?.isSymbolicLink()) return { target: readlinkSync(path) };
  if (status?.isDirectory()) {
    return {
      modified: status.mtimeMs,
      *list() {
        for (const name of readdirSync(path)) {
          const source = hostFile(join(path, name));
          if (source) yield [name, source];
        }
      },
    };
  }
  // デバイスやソケットは見せない
  if (!status?.isFile()) return undefined;
  return {
    ...openImage(path),
    modified: status.mtimeMs,
    isExecutable: (status.mode & 0o100) !== 0,
  };
}
