// JDKのイメージのファイルの情報。中身は、メモリとして読む (libraries.tsのgetNativeMap)。
// ほかのファイルは、あるかどうかも分からないので、「未実装」で落とす。

import type { JavaObject } from "./heap.ts";
import type { Memory } from "./memory.ts";
import type { NativeAccess, Natives } from "./natives.ts";
import { JAVA_HOME } from "./system-natives.ts";

const DISPATCHER = "sun/nio/fs/UnixNativeDispatcher";
const ATTRIBUTES = "sun/nio/fs/UnixFileAttributes";
const ATTRIBUTES_TYPE = `L${ATTRIBUTES};`;
const IMAGE = `${JAVA_HOME}/lib/modules`;
/** st_modeの値。種類と、誰でも読めることを表す */
const [DIRECTORY, REGULAR_FILE] = [0o040555, 0o100444];
const R_OK = 4;
const EACCES = 13;

export function imageFileNatives(vm: NativeAccess, memory: Memory): Natives {
  /** 番地から始まる、0で終わるパス */
  const pathAt = (address: bigint): string => {
    const bytes: number[] = [];
    for (let at = Number(address); ; at++) {
      const { view, offset } = memory.at(at, 1);
      const byte = view.getUint8(offset);
      if (byte === 0) return new TextDecoder().decode(new Uint8Array(bytes));
      bytes.push(byte);
    }
  };
  /** イメージか、その上のディレクトリなら、ディレクトリかどうか */
  const isDirectory = (method: string, path: string): boolean => {
    if (vm.jdkImage && path === IMAGE) return false;
    if (vm.jdkImage && `${IMAGE}/`.startsWith(path.endsWith("/") ? path : `${path}/`)) return true;
    return vm.unimplemented(DISPATCHER, method, `ファイル${path}`);
  };
  const stat = (method: string) => (address: bigint, attributes: JavaObject) => {
    const directory = isDirectory(method, pathAt(address));
    const set = (name: string, descriptor: string, value: number | bigint) => vm.setField(attributes, ATTRIBUTES, name, descriptor, value);
    set("st_mode", "I", directory ? DIRECTORY : REGULAR_FILE);
    set("st_nlink", "I", 1);
    // 時刻と番号は、イメージからは分からないので、0のままにする
    set("st_size", "J", directory ? 0n : BigInt(vm.jdkImage!.size));
  };
  return {
    [`${DISPATCHER}.stat0(J${ATTRIBUTES_TYPE})I`]: (address: bigint, attributes: JavaObject) => {
      stat("stat0")(address, attributes);
      return 0;
    },
    [`${DISPATCHER}.lstat0(J${ATTRIBUTES_TYPE})V`]: stat("lstat0"),
    [`${DISPATCHER}.access0(JI)I`]: (address: bigint, mode: number) => {
      const executable = isDirectory("access0", pathAt(address)) ? 1 : 0;
      return (mode & ~(R_OK | executable)) === 0 ? 0 : EACCES;
    },
  };
}
