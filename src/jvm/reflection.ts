// java.lang.Classとリフレクションのnativeメソッド。

import {
  ACC_ABSTRACT, ACC_FINAL, ACC_INTERFACE, ACC_PUBLIC, ACC_STATIC, parseDescriptor, type ClassFile, type Field,
  type Constant, type Method,
} from "../classfile/parser.ts";
import type { JavaObject } from "./heap.ts";
import { external, PRIMITIVES, type NativeAccess, type Natives } from "./natives.ts";
import type { Reference, Task } from "./tasks.ts";

const FIELD = "java/lang/reflect/Field";
const METHOD = "java/lang/reflect/Method";
const CONSTANT_POOL = "jdk/internal/reflect/ConstantPool";
const CONSTRUCTOR = "java/lang/reflect/Constructor";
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

/** 非公開のメンバーを互いに使えるクラスの、代表になるクラス */
export const nestHostOf = (vm: NativeAccess, name: string): string => vm.classFile(name)?.nestHost ?? name;

/** アノテーションの中身を読むのに使う定数 */
function constantPoolNatives(vm: NativeAccess): Natives {
  const constant = <T extends Constant["tag"]>(type: JavaObject, index: number, tag: T) => {
    const entry = vm.classFile(vm.mirroredName(type))!.constants.get(index);
    if (entry.tag !== tag) throw new Error(`定数プールの${index}番が${tag}ではない`);
    return entry as Constant & { tag: T };
  };
  const scratch = new DataView(new ArrayBuffer(8));
  const key = (name: string, result: string) => `${CONSTANT_POOL}.${name}(Ljava/lang/Object;I)${result}`;
  return {
    [key("getUTF8At0", "Ljava/lang/String;")]: (_: unknown, type: JavaObject, index: number) =>
      vm.intern(constant(type, index, "utf8").value),
    [key("getIntAt0", "I")]: (_: unknown, type: JavaObject, index: number) => constant(type, index, "int").value,
    [key("getLongAt0", "J")]: (_: unknown, type: JavaObject, index: number) => constant(type, index, "long").value,
    [key("getFloatAt0", "F")]: (_: unknown, type: JavaObject, index: number) => {
      scratch.setUint32(0, constant(type, index, "float").bits);
      return scratch.getFloat32(0);
    },
    [key("getDoubleAt0", "D")]: (_: unknown, type: JavaObject, index: number) => {
      scratch.setBigUint64(0, constant(type, index, "double").bits);
      return scratch.getFloat64(0);
    },
  };
}

export function reflectionNatives(vm: NativeAccess): Natives {
  const nameOf = (mirror: JavaObject) => vm.mirroredName(mirror);
  const isPrimitive = (name: string) => Object.values(PRIMITIVES).includes(name) || name === "void";

  const byteArray = (bytes: Uint8Array) => {
    const array = vm.newArray("[B", bytes.length);
    bytes.forEach((byte, i) => vm.setElement(array, i, byte));
    return array;
  };
  const optionalBytes = (bytes: Uint8Array | undefined) => (bytes ? byteArray(bytes) : null);
  const reflectedMethod = (executable: JavaObject): Method => {
    const kind = vm.classNameOf(executable);
    const className = nameOf(vm.getField(executable, kind, "clazz", "Ljava/lang/Class;") as JavaObject);
    return vm.classFile(className)!.methods[vm.getField(executable, kind, "slot", "I") as number]!;
  };
  const classArray = (mirrors: JavaObject[]) => arrayOf("java/lang/Class", mirrors);
  const arrayOf = (name: string, items: JavaObject[]) => {
    const array = vm.newArray(`[L${name};`, items.length);
    items.forEach((item, i) => vm.setElement(array, i, item));
    return array;
  };

  /** java.lang.reflect.MethodかConstructor */
  function* newExecutable(className: string, declaring: JavaObject, method: Method, slot: number): Task<JavaObject> {
    const object = vm.allocate(className);
    const set = (name: string, descriptor: string, value: unknown) => vm.setField(object, className, name, descriptor, value);
    const { params, result } = parseDescriptor(method.descriptor);
    set("clazz", "Ljava/lang/Class;", declaring);
    set("slot", "I", slot);
    set("parameterTypes", "[Ljava/lang/Class;", classArray(params.map(vm.typeMirror)));
    set("exceptionTypes", "[Ljava/lang/Class;", classArray(method.exceptions.map(vm.mirrorOf)));
    set("modifiers", "I", method.flags);
    if (method.signature) set("signature", "Ljava/lang/String;", yield* vm.newString(method.signature));
    if (method.annotations) set("annotations", "[B", byteArray(method.annotations));
    if (method.parameterAnnotations) set("parameterAnnotations", "[B", byteArray(method.parameterAnnotations));
    if (className === METHOD) {
      set("name", "Ljava/lang/String;", vm.intern(method.name));
      set("returnType", "Ljava/lang/Class;", vm.typeMirror(result));
      if (method.annotationDefault) set("annotationDefault", "[B", byteArray(method.annotationDefault));
    }
    return object;
  }

  function* declaredExecutables(className: string, type: JavaObject, publicOnly: number): Task<JavaObject> {
    yield* vm.initialize(className);
    const found: JavaObject[] = [];
    for (const [slot, method] of (vm.classFile(nameOf(type))?.methods ?? []).entries()) {
      if (method.name === "<clinit>" || (method.name === "<init>") !== (className === CONSTRUCTOR)) continue;
      if (!publicOnly || method.flags & ACC_PUBLIC) found.push(yield* newExecutable(className, type, method, slot));
    }
    return arrayOf(className, found);
  }

  function* newField(declaring: JavaObject, field: Field, slot: number): Task<JavaObject> {
    const object = vm.allocate(FIELD);
    const set = (name: string, descriptor: string, value: unknown) => vm.setField(object, FIELD, name, descriptor, value);
    set("clazz", "Ljava/lang/Class;", declaring);
    set("slot", "I", slot);
    set("name", "Ljava/lang/String;", vm.intern(field.name));
    set("type", "Ljava/lang/Class;", vm.typeMirror(field.descriptor));
    set("modifiers", "I", field.flags & FIELD_MODIFIERS);
    set("trustedFinal", "Z", Number(isTrustedFinal(vm.classFile(nameOf(declaring))!, field)));
    if (field.signature) set("signature", "Ljava/lang/String;", yield* vm.newString(field.signature));
    if (field.annotations) set("annotations", "[B", byteArray(field.annotations));
    return object;
  }

  const innerClassOf = (type: JavaObject) =>
    vm.classFile(nameOf(type))?.innerClasses.find(({ className }) => className === nameOf(type));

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
      return classArray(names.map(vm.mirrorOf));
    },
    "java/lang/Class.isHidden()Z": (type: JavaObject) => Number(vm.classFile(nameOf(type))?.isHidden ?? false),
    "jdk/internal/reflect/Reflection.getClassAccessFlags(Ljava/lang/Class;)I": (type: JavaObject) =>
      vm.classFile(nameOf(type))?.flags ?? ACC_PUBLIC | ACC_FINAL | ACC_ABSTRACT,
    "java/lang/Class.getNestHost0()Ljava/lang/Class;": (type: JavaObject) => vm.mirrorOf(nestHostOf(vm, nameOf(type))),
    "java/lang/Class.getNestMembers0()[Ljava/lang/Class;": (type: JavaObject) => {
      const host = nestHostOf(vm, nameOf(type));
      return classArray([host, ...(vm.classFile(host)?.nestMembers ?? [])].map(vm.mirrorOf));
    },
    "java/lang/Class.getPermittedSubclasses0()[Ljava/lang/Class;": (type: JavaObject) => {
      const names = vm.classFile(nameOf(type))?.permittedSubclasses;
      return names ? classArray(names.map(vm.mirrorOf)) : null;
    },
    "jdk/internal/reflect/Reflection.areNestMates(Ljava/lang/Class;Ljava/lang/Class;)Z": (a: JavaObject, b: JavaObject) =>
      Number(nestHostOf(vm, nameOf(a)) === nestHostOf(vm, nameOf(b))),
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
      return classArray(inner.filter(({ outer }) => outer === nameOf(type)).map(({ className }) => vm.mirrorOf(className)));
    },
    "java/lang/Class.isRecord0()Z": (type: JavaObject) => {
      const file = vm.classFile(nameOf(type));
      return Number(file?.superName === "java/lang/Record" && (file.flags & ACC_FINAL) !== 0 && file.recordComponents !== undefined);
    },
    "java/lang/Class.getGenericSignature0()Ljava/lang/String;": function* (type: JavaObject): Task<Reference> {
      const signature = vm.classFile(nameOf(type))?.signature;
      return signature === undefined ? null : yield* vm.newString(signature);
    },
    "java/lang/Class.forName0(Ljava/lang/String;ZLjava/lang/ClassLoader;Ljava/lang/Class;)Ljava/lang/Class;": function* (
      name: Reference, initialize: number, loader: Reference,
    ): Task<JavaObject> {
      const isPlatform = loader !== null && vm.classNameOf(loader) === "jdk/internal/loader/ClassLoaders$PlatformClassLoader";
      if (loader !== null && !isPlatform && loader !== vm.appLoader()) return vm.unimplemented("java/lang/Class", "forName0", "利用者のクラスローダー");
      if (name === null) return yield* vm.throwNew("java/lang/NullPointerException", null);
      const text = vm.text(name)!;
      const className = text.replaceAll(".", "/");
      // 配列なら、クラスローダーに探させるのは要素のクラス
      const element = /^\[+L([^;]+);$/.exec(text)?.[1] ?? text;
      const isPrimitiveArray = /^\[+[BCDFIJSZ]$/.test(text);
      // 名前として使えない形なら、本物もクラスローダーに聞かずに例外を投げる
      const isName = element !== "" && !/[/;[]|^\.|\.\./.test(element);
      const isFound = (isName || isPrimitiveArray) && vm.hasClass(className);
      const elementName = element.replaceAll(".", "/");
      // プラットフォームのクラスローダーは、アプリのクラスローダーのモジュールも探すが、クラスパスは探さない
      const isVisible = isPrimitiveArray || (isPlatform ? vm.isInModule(elementName) : loader !== null || vm.loaderOf(elementName) === null);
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
    // 定数プールの中身の代わりに、クラスを入れておく
    "java/lang/Class.getConstantPool()Ljdk/internal/reflect/ConstantPool;": function* (type: JavaObject): Task<JavaObject> {
      yield* vm.initialize(CONSTANT_POOL);
      const pool = vm.allocate(CONSTANT_POOL);
      vm.setField(pool, CONSTANT_POOL, "constantPoolOop", "Ljava/lang/Object;", type);
      return pool;
    },
    ...constantPoolNatives(vm),
    "java/lang/Class.getRawAnnotations()[B": (type: JavaObject) => optionalBytes(vm.classFile(nameOf(type))?.annotations),
    "java/io/ObjectStreamClass.initNative()V": () => {},
    "java/io/ObjectStreamClass.hasStaticInitializer(Ljava/lang/Class;)Z": (type: JavaObject) =>
      Number(vm.classFile(nameOf(type))?.methods.some(({ name }) => name === "<clinit>") ?? false),
    "java/lang/Class.getRawTypeAnnotations()[B": (type: JavaObject) => optionalBytes(vm.classFile(nameOf(type))?.typeAnnotations),
    "java/lang/reflect/Field.getTypeAnnotationBytes0()[B": (field: JavaObject) => optionalBytes(reflectedField(vm, field).field.typeAnnotations),
    "java/lang/reflect/Executable.getTypeAnnotationBytes0()[B": (executable: JavaObject) => optionalBytes(reflectedMethod(executable).typeAnnotations),
    "java/lang/reflect/Executable.getParameters0()[Ljava/lang/reflect/Parameter;": function* (executable: JavaObject): Task<Reference> {
      const PARAMETER = "java/lang/reflect/Parameter";
      const { parameters } = reflectedMethod(executable);
      if (!parameters) return null;
      yield* vm.initialize(PARAMETER);
      const made: JavaObject[] = [];
      for (const [index, { name, flags }] of parameters.entries()) {
        const object = vm.allocate(PARAMETER);
        const set = (field: string, descriptor: string, value: unknown) => vm.setField(object, PARAMETER, field, descriptor, value);
        if (name !== undefined) set("name", "Ljava/lang/String;", vm.intern(name));
        set("modifiers", "I", flags);
        set("executable", "Ljava/lang/reflect/Executable;", executable);
        set("index", "I", index);
        made.push(object);
      }
      return arrayOf(PARAMETER, made);
    },
    "java/lang/Class.getRecordComponents0()[Ljava/lang/reflect/RecordComponent;": function* (type: JavaObject): Task<JavaObject> {
      const COMPONENT = "java/lang/reflect/RecordComponent";
      yield* vm.initialize(COMPONENT);
      yield* vm.initialize(METHOD);
      const { recordComponents = [], methods } = vm.classFile(nameOf(type))!;
      const made: JavaObject[] = [];
      for (const { name, descriptor, signature, annotations, typeAnnotations } of recordComponents) {
        const object = vm.allocate(COMPONENT);
        const set = (field: string, descriptor: string, value: unknown) => vm.setField(object, COMPONENT, field, descriptor, value);
        set("clazz", "Ljava/lang/Class;", type);
        set("name", "Ljava/lang/String;", vm.intern(name));
        set("type", "Ljava/lang/Class;", vm.typeMirror(descriptor));
        const slot = methods.findIndex((each) => each.name === name && each.descriptor === `()${descriptor}`);
        if (slot >= 0) set("accessor", "Ljava/lang/reflect/Method;", yield* newExecutable(METHOD, type, methods[slot]!, slot));
        if (signature) set("signature", "Ljava/lang/String;", yield* vm.newString(signature));
        set("annotations", "[B", optionalBytes(annotations));
        set("typeAnnotations", "[B", optionalBytes(typeAnnotations));
        made.push(object);
      }
      return arrayOf(COMPONENT, made);
    },
    "java/lang/Class.getDeclaredMethods0(Z)[Ljava/lang/reflect/Method;": (type: JavaObject, publicOnly: number) =>
      declaredExecutables(METHOD, type, publicOnly),
    "java/lang/Class.getDeclaredConstructors0(Z)[Ljava/lang/reflect/Constructor;": (type: JavaObject, publicOnly: number) =>
      declaredExecutables(CONSTRUCTOR, type, publicOnly),
    "java/lang/Class.getDeclaredFields0(Z)[Ljava/lang/reflect/Field;": function* (type: JavaObject, publicOnly: number): Task<JavaObject> {
      yield* vm.initialize(FIELD);
      const fields = vm.classFile(nameOf(type))?.fields ?? [];
      const found: JavaObject[] = [];
      for (const [slot, field] of fields.entries()) {
        if (!publicOnly || field.flags & ACC_PUBLIC) found.push(yield* newField(type, field, slot));
      }
      return arrayOf(FIELD, found);
    },
  };
}
