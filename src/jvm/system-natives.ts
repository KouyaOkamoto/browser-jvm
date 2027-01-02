// System、Thread、ファイル記述子など、java.baseの起動に使うnativeメソッド。

import type { JavaObject } from "./heap.ts";
import type { NativeAccess, Natives } from "./natives.ts";
import type { Reference, Task } from "./tasks.ts";

/** SystemProps.Rawの、プロパティの番号の定数。値はJVMが決める */
const PLATFORM_PROPERTIES: Record<string, string> = {
  display_language: "en",
  file_separator: "/",
  java_io_tmpdir: "/tmp",
  line_separator: "\n",
  native_encoding: "UTF-8",
  os_arch: "wasm32",
  os_name: "Browser",
  os_version: "1",
  path_separator: ":",
  stderr_encoding: "UTF-8",
  stdin_encoding: "UTF-8",
  stdout_encoding: "UTF-8",
  sun_arch_data_model: "32",
  sun_cpu_endian: "little",
  sun_io_unicode_encoding: "UnicodeLittle",
  sun_jnu_encoding: "UTF-8",
  user_home: "/",
  user_name: "user",
};
const PLATFORM_PROPERTY_ORDER = [
  "display_country", "display_language", "display_script", "display_variant", "file_separator",
  "format_country", "format_language", "format_script", "format_variant",
  "ftp_nonProxyHosts", "ftp_proxyHost", "ftp_proxyPort", "http_nonProxyHosts", "http_proxyHost", "http_proxyPort",
  "https_proxyHost", "https_proxyPort", "java_io_tmpdir", "line_separator", "native_encoding", "os_arch", "os_name",
  "os_version", "path_separator", "socksNonProxyHosts", "socksProxyHost", "socksProxyPort", "stderr_encoding",
  "stdin_encoding", "stdout_encoding", "sun_arch_abi", "sun_arch_data_model", "sun_cpu_endian", "sun_cpu_isalist",
  "sun_io_unicode_encoding", "sun_jnu_encoding", "sun_os_patch_level", "user_dir", "user_home", "user_name",
];
export const JAVA_HOME = "/java";
/**
 * 作業ディレクトリ。クラスパスの "." はここを指す。
 * "/" にすると、どの絶対パスもクラスパスの中にあることになるので、ほかと重ならない場所にする
 */
export const workingDirectory = (vm: NativeAccess): string => vm.properties["user.dir"] ?? "/app";
/** JVMが用意するシステムプロパティ。利用者の指定で上書きできる */
const VM_PROPERTIES: Record<string, string> = {
  "java.home": JAVA_HOME,
  "java.vm.specification.name": "Java Virtual Machine Specification",
  "java.vm.specification.vendor": "Oracle Corporation",
  "java.vm.specification.version": "25",
  "java.vm.name": "browser-jvm",
  "java.vm.vendor": "browser-jvm",
  "java.vm.version": "0",
  "java.vm.info": "compiled mode",
  "java.class.path": "",
  "java.library.path": "",
  "sun.boot.library.path": "",
  // JDKのイメージは、ファイルを開かずに、全体がメモリにあるものとして読む
  "jdk.image.map.all": "true",
};

const MEMORY = 4n * 1024n * 1024n * 1024n;
const started = performance.now();

export function systemNatives(vm: NativeAccess): Natives {
  function* strings(values: (string | undefined)[]): Task<JavaObject> {
    const array = vm.newArray("[Ljava/lang/String;", values.length);
    for (const [i, value] of values.entries()) if (value !== undefined) vm.setElement(array, i, yield* vm.newString(value));
    return array;
  }
  const nothing = () => {};
  const setStream = (name: string, type: string) => (stream: Reference) =>
    vm.setStatic("java/lang/System", name, `Ljava/io/${type};`, stream);
  const descriptorOf = (stream: JavaObject, type: string) =>
    vm.getField(vm.getField(stream, type, "fd", "Ljava/io/FileDescriptor;") as JavaObject, "java/io/FileDescriptor", "fd", "I") as number;

  return {
    "jdk/internal/misc/PreviewFeatures.isPreviewEnabled()Z": () => 0,
    "jdk/internal/util/SystemProps$Raw.platformProperties()[Ljava/lang/String;": () =>
      strings(PLATFORM_PROPERTY_ORDER.map((name) => (name === "user_dir" ? workingDirectory(vm) : PLATFORM_PROPERTIES[name]))),
    "jdk/internal/util/SystemProps$Raw.vmProperties()[Ljava/lang/String;": () =>
      strings([...Object.entries({ ...VM_PROPERTIES, ...vm.properties }).flat(), undefined, undefined]),
    "java/lang/System.setIn0(Ljava/io/InputStream;)V": setStream("in", "InputStream"),
    "java/lang/System.setOut0(Ljava/io/PrintStream;)V": setStream("out", "PrintStream"),
    "java/lang/System.setErr0(Ljava/io/PrintStream;)V": setStream("err", "PrintStream"),
    "java/lang/System.identityHashCode(Ljava/lang/Object;)I": (object: Reference) => (object === null ? 0 : vm.identityHash(object)),
    "java/lang/System.nanoTime()J": () => BigInt(Math.round((performance.now() - started) * 1e6)),
    "java/lang/System.currentTimeMillis()J": () => BigInt(Date.now()),

    "java/lang/Runtime.availableProcessors()I": () => 1,
    // JavaScriptからは、メモリの実際の使用量が分からない
    "java/lang/Runtime.maxMemory()J": () => MEMORY,

    "java/lang/Thread.registerNatives()V": nothing,
    "java/lang/Thread.currentThread()Ljava/lang/Thread;": () => vm.currentThread(),
    // 仮想スレッドがないので、運んでいるスレッドは、いつも今のスレッド
    "java/lang/Thread.currentCarrierThread()Ljava/lang/Thread;": () => vm.currentThread(),
    "java/lang/Thread.setPriority0(I)V": nothing,
    "java/lang/Thread.start0()V": (thread: JavaObject) => {
      // 起動中に始まるスレッドと、java.lang.ref.Cleanerのスレッドは、GCが消した参照を片付けるだけ。
      // 参照を消すことはないので、動かす必要がない
      const holder = vm.getField(thread, "java/lang/Thread", "holder", "Ljava/lang/Thread$FieldHolder;") as JavaObject;
      const task = vm.getField(holder, "java/lang/Thread$FieldHolder", "task", "Ljava/lang/Runnable;") as Reference;
      const isCleaner = task !== null && vm.classNameOf(task) === "jdk/internal/ref/CleanerImpl";
      if (vm.isBooted() && !isCleaner) vm.unimplemented("java/lang/Thread", "start0", "スレッド");
    },

    // スレッドが1つなので、待っているスレッドはない。ロックを持っているかは、まだ調べていない
    "java/lang/Object.notify()V": nothing,
    "java/lang/Object.notifyAll()V": nothing,

    "jdk/internal/misc/VM.initialize()V": nothing,
    "jdk/internal/misc/ScopedMemoryAccess.registerNatives()V": nothing,
    "jdk/internal/misc/CDS.getCDSConfigStatus()I": () => 0,
    "jdk/internal/misc/CDS.initializeFromArchive(Ljava/lang/Class;)V": nothing,
    "jdk/internal/misc/CDS.getRandomSeedForDumping()J": () => 0n,
    // ブラウザにはシグナルがない。-1を返すと、java.baseが「知らないシグナル」として扱う
    "jdk/internal/misc/Signal.findSignal0(Ljava/lang/String;)I": () => -1,

    // 参照先は、WeakReferenceなどからも普通の参照でつないだままにする。GCに消されることはない
    "java/lang/ref/Finalizer.isFinalizationEnabled()Z": () => 0,
    "java/lang/ref/Reference.get0()Ljava/lang/Object;": (reference: JavaObject) => vm.getField(reference, "java/lang/ref/Reference", "referent", "Ljava/lang/Object;"),
    "java/lang/ref/Reference.clear0()V": (reference: JavaObject) =>
      vm.setField(reference, "java/lang/ref/Reference", "referent", "Ljava/lang/Object;", null),
    "java/lang/ref/Reference.refersTo0(Ljava/lang/Object;)Z": (reference: JavaObject, object: Reference) =>
      Number(vm.getField(reference, "java/lang/ref/Reference", "referent", "Ljava/lang/Object;") === object),

    "java/io/FileDescriptor.initIDs()V": nothing,
    "java/io/FileDescriptor.getHandle(I)J": () => -1n,
    "java/io/FileDescriptor.getAppend(I)Z": () => 0,
    "java/io/FileInputStream.initIDs()V": nothing,
    "java/io/FileOutputStream.initIDs()V": nothing,
    "java/io/FileOutputStream.writeBytes([BIIZ)V": (stream: JavaObject, bytes: JavaObject, from: number, count: number) =>
      vm.write(descriptorOf(stream, "java/io/FileOutputStream"), Uint8Array.from({ length: count }, (_, i) => vm.element(bytes, from + i) as number)),
  };
}
