// JDKのイメージ (lib/modules) を、Nodeでファイルから読む。
import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { JdkImage } from "./memory.ts";

/** 読むたびに開くので、閉じ忘れることがない */
export const openImage = (path: string): JdkImage => ({
  size: statSync(path).size,
  read(offset, length) {
    const file = openSync(path, "r");
    try {
      const bytes = new Uint8Array(length);
      for (let at = 0; at < length; ) {
        const count = readSync(file, bytes, at, length - at, offset + at);
        if (count === 0) throw new Error(`${path}が途中で終わっている`);
        at += count;
      }
      return bytes;
    } finally {
      closeSync(file);
    }
  },
});
