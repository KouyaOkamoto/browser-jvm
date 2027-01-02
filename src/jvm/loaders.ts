// モジュールとクラスローダーのnativeメソッド。クラスを探して変換する処理は、jvm.tsにある。

import type { JavaObject } from "./heap.ts";
import type { NativeAccess, Natives } from "./natives.ts";
import { bytesOf } from "./method-handles.ts";
import type { Reference, Task } from "./tasks.ts";

export function loaderNatives(vm: NativeAccess): Natives {
  const nothing = () => {};
  const internal = (name: string) => name.replaceAll(".", "/");
  const MODULE = "Ljava/lang/Module;";
  /** ファイルシステムを作るまでは、シンボリックリンクがないものとして、文字だけで正規化する */
  const canonical = (path: string) => {
    const parts: string[] = [];
    for (const part of path.split("/")) {
      if (part === "..") parts.pop();
      else if (part !== "" && part !== ".") parts.push(part);
    }
    return `/${parts.join("/")}`;
  };
  return {
    "java/io/UnixFileSystem.initIDs()V": nothing,
    "java/io/UnixFileSystem.canonicalize0(Ljava/lang/String;)Ljava/lang/String;": (_: unknown, path: JavaObject) =>
      vm.newString(canonical(vm.text(path)!)),
    "java/io/UnixFileSystem.getBooleanAttributes0(Ljava/io/File;)I": (_: unknown, file: JavaObject) => {
      const path = canonical(vm.text(vm.getField(file, "java/io/File", "path", "Ljava/lang/String;") as JavaObject)!);
      // クラスを探すディレクトリのことだけは、ファイルシステムがなくても分かる
      const classPath = (vm.properties["java.class.path"] ?? "").split(":").map((each) => canonical(`/${each}`));
      // クラスのファイルがないことも、クラスを探せば分かる
      const isMissingClass = classPath.some((directory) => {
        const prefix = directory === "/" ? "/" : `${directory}/`;
        return path.startsWith(prefix) && path.endsWith(".class") && !vm.hasClass(path.slice(prefix.length, -".class".length));
      });
      if (isMissingClass) return 0;
      if (!classPath.includes(path)) return vm.unimplemented("java/io/UnixFileSystem", "getBooleanAttributes0", `ファイル${path}`);
      const [EXISTS, DIRECTORY] = [1, 4]; // java.io.FileSystemのBA_で始まる定数
      return EXISTS | DIRECTORY;
    },
    "java/lang/ClassLoader.registerNatives()V": nothing,
    "java/lang/ClassLoader.findBootstrapClass(Ljava/lang/String;)Ljava/lang/Class;": (name: JavaObject) => {
      const className = internal(vm.text(name)!);
      return vm.hasClass(className) && vm.isBase(className) ? vm.mirrorOf(className) : null;
    },
    // アプリのクラスはJVMが直接探すので、どれも読み込み済みとして返す
    "java/lang/ClassLoader.findLoadedClass0(Ljava/lang/String;)Ljava/lang/Class;": (loader: JavaObject, name: JavaObject) => {
      const className = internal(vm.text(name)!);
      return loader === vm.appLoader() && vm.hasClass(className) && !vm.isBase(className) ? vm.mirrorOf(className) : null;
    },
    "java/lang/ClassLoader.defineClass1(Ljava/lang/ClassLoader;Ljava/lang/String;[BIILjava/security/ProtectionDomain;Ljava/lang/String;)Ljava/lang/Class;":
      function* (
        loader: Reference, _name: Reference, bytes: JavaObject, offset: number, length: number, domain: Reference,
      ): Task<JavaObject> {
        if (loader !== null && loader !== vm.appLoader()) return vm.unimplemented("java/lang/ClassLoader", "defineClass1", "利用者のクラスローダー");
        const mirror = vm.mirrorOf(yield* vm.defineClass(bytesOf(vm, bytes, offset, length), loader === null));
        vm.setField(mirror, "java/lang/Class", "protectionDomain", "Ljava/security/ProtectionDomain;", domain);
        return mirror;
      },
    "jdk/internal/loader/BootLoader.setBootLoaderUnnamedModule0(Ljava/lang/Module;)V": nothing,
    "java/lang/Module.defineModule0(Ljava/lang/Module;ZLjava/lang/String;Ljava/lang/String;[Ljava/lang/Object;)V": (
      module: JavaObject, _isOpen: number, version: Reference, _location: Reference, packages: JavaObject,
    ) => {
      vm.moduleVersions.set(module, version);
      const name = vm.text(vm.getField(module, "java/lang/Module", "name", "Ljava/lang/String;") as Reference);
      if (name === "java.base") vm.defineBaseModule(module);
      // 起動中に定義されるのはJDKのモジュール。java.baseのほかは、まだクラスを読めない
      if (!vm.isBooted()) return;
      const loader = vm.getField(module, "java/lang/Module", "loader", "Ljava/lang/ClassLoader;") as Reference;
      if (loader !== null && loader !== vm.appLoader()) return vm.unimplemented("java/lang/Module", "defineModule0", "利用者のクラスローダー");
      const names = Array.from({ length: vm.arrayLength(packages) }, (_, i) => vm.text(vm.arrayItem(packages, i))!);
      vm.addPackages(module, loader !== null, names);
    },
    // モジュールの公開範囲は、java.baseのコードが自分で調べる。JVMは、クラスを使うときの検査をまだしていない
    [`java/lang/Module.addReads0(${MODULE}${MODULE})V`]: nothing,
    [`java/lang/Module.addExports0(${MODULE}Ljava/lang/String;${MODULE})V`]: nothing,
    [`java/lang/Module.addExportsToAll0(${MODULE}Ljava/lang/String;)V`]: nothing,
    [`java/lang/Module.addExportsToAllUnnamed0(${MODULE}Ljava/lang/String;)V`]: nothing,
  };
}
