// java.lang.Classとリフレクションのnativeメソッド。

import {
  ACC_ABSTRACT, ACC_FINAL, ACC_INTERFACE, ACC_PUBLIC, ACC_STATIC, type ClassFile, type Field,
} from "../classfile/parser.ts";
import type { JavaObject } from "./heap.ts";
import { external, PRIMITIVES, type NativeAccess, type Natives } from "./natives.ts";
import type { Reference, Task } from "./tasks.ts";

const FIELD = "java/lang/reflect/Field";
/** Field.getModifiersが返すフラグ */
export const FIELD_MODIFIERS = 0x50df;

/** staticフィールドと、レコードのフィールドは、finalならリフレクションでも書き換えられない */
export const isTrustedFinal = (owner: ClassFile, { flags }: Field): boolean =>
  (flags & ACC_FINAL) !== 0 && ((flags & ACC_STATIC) !== 0 || owner.superName === "java/lang/Record");

/** java.lang.reflect.Fieldのオブジェクトが表すフィールド */
export function reflectedField(vm: NativeAccess, object: JavaObject): { className: string; field: Field } {
  const className = vm.mirroredName(vm.getField(object, FIELD, "clazz", "Ljava/lang/Class;") as JavaObject);
  return { className, field: vm.classFile(className)!.fields[vm.getField(object, FIELD, "slot", "I") as number]! };
}

export function reflectionNatives(vm: NativeAccess): Natives {
  const nameOf = (mirror: JavaObject) => vm.mirroredName(mirror);
  const isPrimitive = (name: string) => Object.values(PRIMITIVES).includes(name) || name === "void";
  /** 型の記述子が表すClassのオブジェクト */
  const typeOf = (descriptor: string) => {
    const primitive = PRIMITIVES[descriptor];
    return primitive ? vm.primitiveMirror(primitive) : vm.mirrorOf(descriptor.replace(/^L(.*);$/, "$1"));
  };

  function* newField(declaring: JavaObject, field: Field, slot: number): Task<JavaObject> {
    const object = vm.allocate(FIELD);
    const set = (name: string, descriptor: string, value: unknown) => vm.setField(object, FIELD, name, descriptor, value);
    set("clazz", "Ljava/lang/Class;", declaring);
    set("slot", "I", slot);
    set("name", "Ljava/lang/String;", vm.intern(field.name));
    set("type", "Ljava/lang/Class;", typeOf(field.descriptor));
    set("modifiers", "I", field.flags & FIELD_MODIFIERS);
    set("trustedFinal", "Z", Number(isTrustedFinal(vm.classFile(nameOf(declaring))!, field)));
    if (field.signature) set("signature", "Ljava/lang/String;", yield* vm.newString(field.signature));
    if (field.annotations) {
      const bytes = vm.newArray("[B", field.annotations.length);
      field.annotations.forEach((byte, i) => vm.setElement(bytes, i, byte));
      set("annotations", "[B", bytes);
    }
    return object;
  }

  const innerClassOf = (type: JavaObject) =>
    vm.classFile(nameOf(type))?.innerClasses.find(({ className }) => className === nameOf(type));
  const classArray = (names: string[]) => {
    const array = vm.newArray("[Ljava/lang/Class;", names.length);
    names.forEach((name, i) => vm.setElement(array, i, vm.mirrorOf(name)));
    return array;
  };

  return {
    "java/lang/Class.registerNatives()V": () => {},
    "java/lang/Class.isInstance(Ljava/lang/Object;)Z": (type: JavaObject, object: Reference) =>
      Number(object !== null && vm.isSubclass(vm.classNameOf(object), nameOf(type))),
    "java/lang/Class.isAssignableFrom(Ljava/lang/Class;)Z": (type: JavaObject, from: Reference) => {
      if (from === null) return vm.throwNew("java/lang/NullPointerException", null);
      const [a, b] = [nameOf(from), nameOf(type)];
      return Number(a === b || (!isPrimitive(a) && !isPrimitive(b) && vm.isSubclass(a, b)));
    },
    "java/lang/Class.getSuperclass()Ljava/lang/Class;": (type: JavaObject) => {
      const name = nameOf(type);
      if (name.startsWith("[")) return vm.mirrorOf("java/lang/Object");
      const file = vm.classFile(name);
      return !file || file.flags & ACC_INTERFACE || file.superName === null ? null : vm.mirrorOf(file.superName);
    },
    "java/lang/Class.getInterfaces0()[Ljava/lang/Class;": (type: JavaObject) => {
      const name = nameOf(type);
      const names = name.startsWith("[") ? ["java/lang/Cloneable", "java/io/Serializable"] : (vm.classFile(name)?.interfaces ?? []);
      return classArray(names);
    },
    "java/lang/Class.isHidden()Z": () => 0,
    "jdk/internal/reflect/Reflection.getClassAccessFlags(Ljava/lang/Class;)I": (type: JavaObject) =>
      vm.classFile(nameOf(type))?.flags ?? ACC_PUBLIC | ACC_FINAL | ACC_ABSTRACT,
    // 0番目はgetCallerClass自身、1番目はそれを呼んだメソッド
    "jdk/internal/reflect/Reflection.getCallerClass()Ljava/lang/Class;": () => {
      const caller = vm.callers()[2];
      return caller === undefined ? null : vm.mirrorOf(caller);
    },
    // javaコマンドは、-eaを付けなければassertを調べない
    "java/lang/Class.desiredAssertionStatus0(Ljava/lang/Class;)Z": () => 0,
    "java/lang/Class.initClassName()Ljava/lang/String;": function* (mirror: JavaObject): Task<JavaObject> {
      const name = yield* vm.newString(external(vm.mirroredName(mirror)));
      vm.setField(mirror, "java/lang/Class", "name", "Ljava/lang/String;", name);
      return name;
    },
    "java/lang/Class.getPrimitiveClass(Ljava/lang/String;)Ljava/lang/Class;": (name: JavaObject) => vm.primitiveMirror(vm.text(name)!),
    "java/lang/Class.getDeclaringClass0()Ljava/lang/Class;": (type: JavaObject) => {
      const outer = innerClassOf(type)?.outer;
      return outer == null ? null : vm.mirrorOf(outer);
    },
    "java/lang/Class.getSimpleBinaryName0()Ljava/lang/String;": function* (type: JavaObject): Task<Reference> {
      const name = innerClassOf(type)?.simpleName;
      return name == null ? null : yield* vm.newString(name);
    },
    "java/lang/Class.getEnclosingMethod0()[Ljava/lang/Object;": function* (type: JavaObject): Task<Reference> {
      const enclosing = vm.classFile(nameOf(type))?.enclosingMethod;
      if (!enclosing) return null;
      const array = vm.newArray("[Ljava/lang/Object;", 3);
      vm.setElement(array, 0, vm.mirrorOf(enclosing.className));
      if (enclosing.method) {
        vm.setElement(array, 1, yield* vm.newString(enclosing.method.name));
        vm.setElement(array, 2, yield* vm.newString(enclosing.method.descriptor));
      }
      return array;
    },
    "java/lang/Class.getDeclaredClasses0()[Ljava/lang/Class;": (type: JavaObject) => {
      const inner = vm.classFile(nameOf(type))?.innerClasses ?? [];
      return classArray(inner.filter(({ outer }) => outer === nameOf(type)).map(({ className }) => className));
    },
    "java/lang/Class.isRecord0()Z": (type: JavaObject) => {
      const file = vm.classFile(nameOf(type));
      return Number(file?.superName === "java/lang/Record" && (file.flags & ACC_FINAL) !== 0 && file.isRecord);
    },
    "java/lang/Class.getGenericSignature0()Ljava/lang/String;": function* (type: JavaObject): Task<Reference> {
      const signature = vm.classFile(nameOf(type))?.signature;
      return signature === undefined ? null : yield* vm.newString(signature);
    },
    "java/lang/Class.forName0(Ljava/lang/String;ZLjava/lang/ClassLoader;Ljava/lang/Class;)Ljava/lang/Class;": function* (
      name: Reference, initialize: number, loader: Reference,
    ): Task<JavaObject> {
      if (loader !== null && loader !== vm.appLoader()) return vm.unimplemented("java/lang/Class", "forName0", "利用者のクラスローダー");
      if (name === null) return yield* vm.throwNew("java/lang/NullPointerException", null);
      const text = vm.text(name)!;
      const className = text.replaceAll(".", "/");
      // 配列なら、クラスローダーに探させるのは要素のクラス
      const element = /^\[+L([^;]+);$/.exec(text)?.[1] ?? text;
      const isPrimitiveArray = /^\[+[BCDFIJSZ]$/.test(text);
      // 名前として使えない形なら、本物もクラスローダーに聞かずに例外を投げる
      const isName = element !== "" && !/[/;[]|^\.|\.\./.test(element);
      const isFound = (isName || isPrimitiveArray) && vm.hasClass(className);
      const isVisible = loader !== null || isPrimitiveArray || vm.isBase(element.replaceAll(".", "/"));
      if (!isFound || !isVisible) {
        // アプリのクラスローダーなら、loadClassに探させる。見つからないので、中で例外が投げられる
        if (loader !== null && isName) {
          yield* vm.invoke(loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", yield* vm.newString(element));
        }
        // JVMが自分で投げるときのメッセージは、本物でも内部の形の名前になる
        return yield* vm.throwNew("java/lang/ClassNotFoundException", className);
      }
      if (initialize) yield* vm.initialize(className);
      return vm.mirrorOf(className);
    },
    "java/lang/Class.getDeclaredFields0(Z)[Ljava/lang/reflect/Field;": function* (type: JavaObject, publicOnly: number): Task<JavaObject> {
      yield* vm.initialize(FIELD);
      const fields = vm.classFile(nameOf(type))?.fields ?? [];
      const found: JavaObject[] = [];
      for (const [slot, field] of fields.entries()) {
        if (!publicOnly || field.flags & ACC_PUBLIC) found.push(yield* newField(type, field, slot));
      }
      const array = vm.newArray(`[L${FIELD};`, found.length);
      found.forEach((field, i) => vm.setElement(array, i, field));
      return array;
    },
  };
}
