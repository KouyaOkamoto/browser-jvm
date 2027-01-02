// java.baseが使うネイティブのライブラリ。中身は自作JVMのnativeメソッドなので、読み込みは名前だけで済む。

import type { JavaObject } from "./heap.ts";
import { IMAGE_ADDRESS } from "./memory.ts";
import type { NativeAccess, Natives } from "./natives.ts";
import { JAVA_HOME, workingDirectory } from "./system-natives.ts";
import type { Reference, Task } from "./tasks.ts";

/** 読み込んだことにするライブラリ。中の未実装のnativeメソッドは、呼ばれたときに名前つきで落ちる */
const BUILT_IN = ["java", "jimage", "net", "nio", "zip"];
const LIBRARY = "jdk/internal/loader/NativeLibraries$NativeLibraryImpl";
const DIRECT_BUFFER = "java/nio/DirectByteBuffer";
const JNI_VERSION = 0x0018_0000; // JNI_VERSION_24

export function libraryNatives(vm: NativeAccess): Natives {
  const bytes = (text: string): JavaObject => {
    const encoded = new TextEncoder().encode(text);
    const array = vm.newArray("[B", encoded.length);
    for (const [i, byte] of encoded.entries()) vm.setElement(array, i, byte);
    return array;
  };
  return {
    "java/lang/System.mapLibraryName(Ljava/lang/String;)Ljava/lang/String;": (name: JavaObject) => vm.newString(`lib${vm.text(name)}.so`),
    "jdk/internal/loader/NativeLibraries.findBuiltinLib(Ljava/lang/String;)Ljava/lang/String;": function* (file: JavaObject): Task<Reference> {
      const name = /^lib(.*)\.so$/.exec(vm.text(file)!)?.[1];
      return name !== undefined && BUILT_IN.includes(name) ? yield* vm.newString(name) : null;
    },
    "jdk/internal/loader/NativeLibraries.load(Ljdk/internal/loader/NativeLibraries$NativeLibraryImpl;Ljava/lang/String;ZZ)Z": (
      library: JavaObject, name: JavaObject, isBuiltIn: number,
    ) => {
      if (!isBuiltIn) vm.unimplemented("jdk/internal/loader/NativeLibraries", "load", `ライブラリ${vm.text(name)}`);
      vm.setField(library, LIBRARY, "handle", "J", 1n);
      vm.setField(library, LIBRARY, "jniVersion", "I", JNI_VERSION);
      return 1;
    },
    // 起動したときのディレクトリ。ファイルを読み書きする処理は、まだない
    "sun/nio/fs/UnixNativeDispatcher.getcwd()[B": () => bytes(workingDirectory(vm)),
    // OSによって使えたり使えなかったりする機能は、どれもないと答える
    "sun/nio/fs/UnixNativeDispatcher.init()I": () => 0,
    "sun/nio/fs/LinuxNativeDispatcher.init()V": () => {},
    "jdk/internal/jimage/NativeImageBuffer.getNativeMap(Ljava/lang/String;)Ljava/nio/ByteBuffer;": function* (path: JavaObject): Task<Reference> {
      if (!vm.jdkImage || vm.text(path) !== `${JAVA_HOME}/lib/modules`) return null;
      yield* vm.initialize(DIRECT_BUFFER);
      const buffer = vm.allocate(DIRECT_BUFFER);
      const { method } = vm.findMethod(DIRECT_BUFFER, "<init>", "(JJ)V")!;
      const constructor = vm.selectMethod(DIRECT_BUFFER, method, null);
      yield* vm.invokeAny(constructor, ["a", "l", "l"], undefined, [buffer, BigInt(IMAGE_ADDRESS), BigInt(vm.jdkImage.size)]);
      return buffer;
    },
  };
}
