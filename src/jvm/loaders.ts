// モジュールとクラスローダーのnativeメソッド。クラスを探して変換する処理は、jvm.tsにある。

import type { JavaObject } from "./heap.ts";
import type { NativeAccess, Natives } from "./natives.ts";
import { bytesOf } from "./method-handles.ts";
import type { Reference, Task } from "./tasks.ts";

export function loaderNatives(vm: NativeAccess): Natives {
  const nothing = () => {};
  const internal = (name: string) => name.replaceAll(".", "/");
  const MODULE = "Ljava/lang/Module;";
  return {
    "java/lang/ClassLoader.registerNatives()V": nothing,
    "java/lang/ClassLoader.findBootstrapClass(Ljava/lang/String;)Ljava/lang/Class;": (name: JavaObject) => {
      const className = internal(vm.text(name)!);
      return vm.hasClass(className) && vm.loaderOf(className) === null ? vm.mirrorOf(className) : null;
    },
    // クラスはJVMが直接探すので、どれも読み込み済みとして返す
    "java/lang/ClassLoader.findLoadedClass0(Ljava/lang/String;)Ljava/lang/Class;": (loader: JavaObject, name: JavaObject) => {
      const className = internal(vm.text(name)!);
      return vm.hasClass(className) && vm.loaderOf(className) === loader ? vm.mirrorOf(className) : null;
    },
    // 呼び出し元のうち、JDKのものでない、一番内側のクラスローダー
    "jdk/internal/misc/VM.latestUserDefinedLoader0()Ljava/lang/ClassLoader;": () => {
      const loaders = vm.callers().map((name) => vm.loaderOf(name));
      return loaders.find((loader) => loader !== null && vm.classNameOf(loader) !== "jdk/internal/loader/ClassLoaders$PlatformClassLoader") ?? null;
    },
    "java/lang/ClassLoader.defineClass1(Ljava/lang/ClassLoader;Ljava/lang/String;[BIILjava/security/ProtectionDomain;Ljava/lang/String;)Ljava/lang/Class;":
      function* (
        loader: Reference, _name: Reference, bytes: JavaObject, offset: number, length: number, domain: Reference,
      ): Task<JavaObject> {
        if (loader !== null && loader !== vm.appLoader()) return vm.unimplemented("java/lang/ClassLoader", "defineClass1", "利用者のクラスローダー");
        const mirror = vm.mirrorOf(yield* vm.defineClass(bytesOf(vm, bytes, offset, length), loader));
        vm.setField(mirror, "java/lang/Class", "protectionDomain", "Ljava/security/ProtectionDomain;", domain);
        return mirror;
      },
    "jdk/internal/loader/BootLoader.setBootLoaderUnnamedModule0(Ljava/lang/Module;)V": nothing,
    "java/lang/Module.defineModule0(Ljava/lang/Module;ZLjava/lang/String;Ljava/lang/String;[Ljava/lang/Object;)V": (
      module: JavaObject, _isOpen: number, version: Reference, _location: Reference, packages: JavaObject,
    ) => {
      vm.moduleVersions.set(module, version);
      const name = vm.text(vm.getField(module, "java/lang/Module", "name", "Ljava/lang/String;") as Reference)!;
      const loader = vm.getField(module, "java/lang/Module", "loader", "Ljava/lang/ClassLoader;") as Reference;
      // 起動中に定義されるのは、JDKのモジュールだけ
      if (vm.isBooted() && loader !== null && loader !== vm.appLoader()) return vm.unimplemented("java/lang/Module", "defineModule0", "利用者のクラスローダー");
      const names = Array.from({ length: vm.arrayLength(packages) }, (_, i) => internal(vm.text(vm.arrayItem(packages, i))!));
      vm.defineModule(name, module, loader, names);
    },
    // モジュールの公開範囲は、java.baseのコードが自分で調べる。JVMは、クラスを使うときの検査をまだしていない
    [`java/lang/Module.addReads0(${MODULE}${MODULE})V`]: nothing,
    [`java/lang/Module.addExports0(${MODULE}Ljava/lang/String;${MODULE})V`]: nothing,
    [`java/lang/Module.addExportsToAll0(${MODULE}Ljava/lang/String;)V`]: nothing,
    [`java/lang/Module.addExportsToAllUnnamed0(${MODULE}Ljava/lang/String;)V`]: nothing,
  };
}
