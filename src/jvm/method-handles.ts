// java.lang.invokeが頼る、JVMの側の処理。docs/adr/0008-method-handles.mdを参照。

import {
  ACC_FINAL, ACC_INTERFACE, ACC_PRIVATE, ACC_PROTECTED, ACC_PUBLIC, ACC_STATIC,
  parseDescriptor, type ClassFile, type DynamicConstant, type Method,
} from "../classfile/parser.ts";
import { INLINE_CALLS, METHOD_HANDLE } from "../translate/class.ts";
import type { JavaFunction, JavaObject } from "./heap.ts";
import { box, unbox } from "./invoke.ts";
import { external, PRIMITIVES, type NativeAccess, type Natives } from "./natives.ts";
import { FIELD_MODIFIERS, isTrustedFinal, nestHostOf } from "./reflection.ts";
import { isTask, Thrown, type Reference, type Task } from "./tasks.ts";

const MEMBER_NAME = "java/lang/invoke/MemberName";
const RESOLVED = "java/lang/invoke/ResolvedMethodName";
const NATIVES = "java/lang/invoke/MethodHandleNatives";
const OBJECT = "Ljava/lang/Object;";
const CLASS = "Ljava/lang/Class;";
const STRING = "Ljava/lang/String;";
const METHOD_TYPE = "Ljava/lang/invoke/MethodType;";
const MEMBER = `L${MEMBER_NAME};`;

// MemberName.flagsの意味 (java.lang.invoke.MethodHandleNatives.Constants)
const IS_METHOD = 0x00010000;
const IS_CONSTRUCTOR = 0x00020000;
const IS_FIELD = 0x00040000;
const CALLER_SENSITIVE = 0x00100000;
const TRUSTED_FINAL = 0x00200000;
const KIND_SHIFT = 24;
const KIND = { getField: 1, getStatic: 2, invokeVirtual: 5, invokeStatic: 6, invokeSpecial: 7, newInvokeSpecial: 8, invokeInterface: 9 } as const;
/** java.base自身の検索。アクセス権を調べない (LM_TRUSTED) */
const TRUSTED = -1;

/** ClassLoader.defineClass0のflags */
const NESTMATE_CLASS = 1;
const HIDDEN_CLASS = 2;

/** 型の名前。Javaのソースコードと同じ書き方 */
const sourceType = (descriptor: string): string =>
  descriptor.startsWith("[") ? `${sourceType(descriptor.slice(1))}[]`
  : descriptor === "V" ? "void" : (PRIMITIVES[descriptor] ?? external(descriptor.slice(1, -1)));
/** リンクのエラーのメッセージに出る、メソッドの書き方 */
const sourceMethod = (className: string, name: string, descriptor: string): string => {
  const { params, result } = parseDescriptor(descriptor);
  return `'${sourceType(result)} ${external(className)}.${name}(${params.map(sourceType).join(", ")})'`;
};
const packageOf = (name: string) => name.slice(0, name.lastIndexOf("/") + 1);

/** 呼び出し命令からは変換のときに特別に扱うので、リフレクションで呼ばれたときだけ、ここに来る */
function reflectiveErrors(vm: NativeAccess): Natives {
  const readAndWrite = ["Set", "Add", "BitwiseOr", "BitwiseAnd", "BitwiseXor"].flatMap((name) => ["", "Acquire", "Release"].map((mode) => `getAnd${name}${mode}`));
  const accessModes = {
    [OBJECT]: [
      "get", "getVolatile", "getOpaque", "getAcquire",
      "compareAndExchange", "compareAndExchangeAcquire", "compareAndExchangeRelease", ...readAndWrite,
    ],
    V: ["set", "setVolatile", "setOpaque", "setRelease"],
    Z: ["compareAndSet", "weakCompareAndSetPlain", "weakCompareAndSet", "weakCompareAndSetAcquire", "weakCompareAndSetRelease"],
  };
  const fail = (subject: string) => () => vm.throwNew("java/lang/UnsupportedOperationException", `${subject} cannot be invoked reflectively`);
  return Object.fromEntries([
    ...["invoke", "invokeExact"].map((name) => [`${METHOD_HANDLE}.${name}([${OBJECT})${OBJECT}`, fail(`MethodHandle.${name}`)]),
    ...Object.entries(accessModes).flatMap(([result, names]) =>
      names.map((name) => [`java/lang/invoke/VarHandle.${name}([${OBJECT})${result}`, fail("VarHandle access mode methods")])),
  ]);
}

export const bytesOf = (vm: NativeAccess, array: JavaObject, offset: number, length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => vm.element(array, offset + i) as number);

/** classファイルの定数と、invokedynamicなどの呼び出し先を求める */
export class Linkage {
  readonly #vm: NativeAccess;

  constructor(vm: NativeAccess) {
    this.#vm = vm;
  }

  *#methodType(descriptor: string): Task<JavaObject> {
    const { params, result } = parseDescriptor(descriptor);
    const types = this.#vm.newArray("[Ljava/lang/Class;", params.length);
    params.forEach((param, i) => this.#vm.setElement(types, i, this.#vm.typeMirror(param)));
    const type = yield* this.#vm.invokeStatic(
      NATIVES, "findMethodHandleType", `(${CLASS}[${CLASS})${METHOD_TYPE}`, this.#vm.typeMirror(result), types,
    );
    return type!;
  }

  *#methodHandle(file: ClassFile, kind: number, index: number): Task<Reference> {
    const { className, name, descriptor } = file.constants.member(index);
    const type = descriptor.startsWith("(") ? yield* this.#methodType(descriptor) : this.#vm.typeMirror(descriptor);
    return yield* this.#vm.invokeStatic(
      NATIVES, "linkMethodHandleConstant", `(${CLASS}I${CLASS}${STRING}${OBJECT})Ljava/lang/invoke/MethodHandle;`,
      this.#vm.mirrorOf(file.name), kind, this.#vm.mirrorOf(className), this.#vm.intern(name), type,
    );
  }

  /** ブートストラップメソッドに渡す形にした定数。数値は箱に入れる */
  *#argument(file: ClassFile, index: number): Task<Reference> {
    const entry = file.constants.get(index);
    const bits = new DataView(new ArrayBuffer(8));
    switch (entry.tag) {
      case "int": return box(this.#vm, "I", entry.value);
      case "long": return box(this.#vm, "J", entry.value);
      case "float":
        bits.setUint32(0, entry.bits);
        return box(this.#vm, "F", bits.getFloat32(0));
      case "double":
        bits.setBigUint64(0, entry.bits);
        return box(this.#vm, "D", bits.getFloat64(0));
      case "string": return this.#vm.intern(file.constants.utf8(entry.index));
      case "class": return this.#vm.mirrorOf(file.constants.className(index));
      case "methodType": return yield* this.#methodType(file.constants.utf8(entry.index));
      case "methodHandle": return yield* this.#methodHandle(file, entry.kind, entry.index);
      case "dynamic": return yield* this.#dynamicConstant(file, entry);
    }
    throw new Error(`ブートストラップメソッドに渡せない定数: ${entry.tag}`);
  }

  *#bootstrap(file: ClassFile, { bootstrapIndex }: { bootstrapIndex: number }): Task<[Reference, Reference]> {
    const { handleIndex, argumentIndexes } = file.bootstrapMethods[bootstrapIndex]!;
    const method = yield* this.#argument(file, handleIndex);
    const values: Reference[] = [];
    for (const index of argumentIndexes) values.push(yield* this.#argument(file, index));
    if (values.length === 0) return [method, null];
    // 1つだけなら、配列に入れずに渡してよい。nullと配列は、引数がない場合や引数の並びと区別できないので入れる
    const [only] = values;
    if (values.length === 1 && only && !this.#vm.classNameOf(only).startsWith("[")) return [method, only];
    const all = this.#vm.newArray("[Ljava/lang/Object;", values.length);
    values.forEach((value, i) => this.#vm.setElement(all, i, value));
    return [method, all];
  }

  *#dynamicConstant(file: ClassFile, entry: DynamicConstant): Task<Reference> {
    const { name, descriptor } = file.constants.nameAndType(entry.nameAndTypeIndex);
    const [method, values] = yield* this.#bootstrap(file, entry);
    return yield* this.#vm.invokeStatic(
      NATIVES, "linkDynamicConstant", `(${OBJECT.repeat(5)})${OBJECT}`,
      this.#vm.mirrorOf(file.name), method, this.#vm.intern(name), this.#vm.typeMirror(descriptor), values,
    );
  }

  /** ldc命令が積む値。数値なら箱から出す */
  *constant(file: ClassFile, index: number): Task<unknown> {
    const entry = file.constants.get(index);
    const value = yield* this.#argument(file, index);
    if (entry.tag !== "dynamic") return value;
    const { descriptor } = file.constants.nameAndType(entry.nameAndTypeIndex);
    return PRIMITIVES[descriptor] ? unbox(this.#vm, value, descriptor) : value;
  }

  /** 呼び出し先のメソッドと、引数の最後に足すオブジェクト */
  *callSite(file: ClassFile, index: number): Task<{ method: JavaFunction; appendix: Reference }> {
    const entry = file.constants.get(index);
    const caller = this.#vm.mirrorOf(file.name);
    const appendix = this.#vm.newArray("[Ljava/lang/Object;", 1);
    let member: Reference;
    if (entry.tag === "invokeDynamic") {
      const { name, descriptor } = file.constants.nameAndType(entry.nameAndTypeIndex);
      const type = yield* this.#methodType(descriptor);
      const [method, values] = yield* this.#bootstrap(file, entry);
      member = yield* this.#vm.invokeStatic(
        NATIVES, "linkCallSite", `(${OBJECT.repeat(5)}[${OBJECT})${MEMBER}`,
        caller, method, this.#vm.intern(name), type, values, appendix,
      );
    } else {
      const { className, name, descriptor } = file.constants.member(index);
      member = yield* this.#vm.invokeStatic(
        NATIVES, "linkMethod", `(${CLASS}I${CLASS}${STRING}${OBJECT}[${OBJECT})${MEMBER}`,
        caller, KIND.invokeVirtual, this.#vm.mirrorOf(className), this.#vm.intern(name), yield* this.#methodType(descriptor), appendix,
      );
    }
    const resolved = this.#vm.getField(member!, MEMBER_NAME, "method", `L${RESOLVED};`) as JavaObject;
    return { method: this.#vm.targetMethod(resolved)!, appendix: this.#vm.arrayItem(appendix, 0) };
  }
}

export function methodHandleNatives(vm: NativeAccess): Natives {
  const get = (member: JavaObject, name: string, descriptor: string) => vm.getField(member, MEMBER_NAME, name, descriptor);
  const set = (member: JavaObject, name: string, descriptor: string, value: unknown) =>
    vm.setField(member, MEMBER_NAME, name, descriptor, value);
  const descriptorOf = (mirror: Reference) => vm.descriptorOf(mirror!);

  /** MemberName.typeは、まだ作られていないMethodTypeの代わりに、戻り値と引数の型の組のこともある */
  function methodDescriptor(type: JavaObject): string {
    const isPair = vm.classNameOf(type).startsWith("[");
    const result = (isPair ? vm.arrayItem(type, 0) : vm.getField(type, "java/lang/invoke/MethodType", "rtype", CLASS)) as JavaObject;
    const params = (isPair ? vm.arrayItem(type, 1) : vm.getField(type, "java/lang/invoke/MethodType", "ptypes", `[${CLASS}`)) as JavaObject;
    const names = Array.from({ length: vm.arrayLength(params) }, (_, i) => descriptorOf(vm.arrayItem(params, i)));
    return `(${names.join("")})${descriptorOf(result)}`;
  }

  /** クラスfromから、ownerのメンバーを使えるか (JVM仕様 5.4.4) */
  const canAccess = (from: string, owner: string, flags: number): boolean =>
    (flags & ACC_PUBLIC) !== 0 || from === owner ||
    (flags & ACC_PRIVATE
      ? nestHostOf(vm, from) === nestHostOf(vm, owner)
      : packageOf(from) === packageOf(owner) || ((flags & ACC_PROTECTED) !== 0 && vm.isSubclass(from, owner)));

  /** 見つかったメソッドを書き込む。refcは、検索を始めたクラス */
  function fillMethod(member: JavaObject, refc: string, owner: ClassFile, method: Method, wanted: number): void {
    const isInterface = (owner.flags & ACC_INTERFACE) !== 0;
    const isDirect = (method.flags & (ACC_PRIVATE | ACC_FINAL)) !== 0 || (owner.flags & ACC_FINAL) !== 0;
    let kind: number;
    if (method.flags & ACC_STATIC) kind = KIND.invokeStatic;
    else if (method.name === "<init>" || wanted === KIND.invokeSpecial || isDirect) kind = KIND.invokeSpecial;
    else kind = isInterface && wanted === KIND.invokeInterface ? KIND.invokeInterface : KIND.invokeVirtual;
    // クラスから探してインターフェースのメソッドが見つかったら、クラスの仮想メソッドとして呼ぶ
    const holder = kind === KIND.invokeVirtual && isInterface ? refc : owner.name;
    const isCallerSensitive = vm.loaderOf(owner.name) === null && method.annotationTypes.includes("Ljdk/internal/reflect/CallerSensitive;");
    const resolved = vm.allocate(RESOLVED);
    vm.setField(resolved, RESOLVED, "vmholder", CLASS, vm.mirrorOf(holder));
    vm.setTarget(resolved, owner.name, method, kind === KIND.invokeVirtual ? holder : undefined);
    set(member, "flags", "I",
      method.flags | (method.name === "<init>" ? IS_CONSTRUCTOR : IS_METHOD) |
      (isCallerSensitive ? CALLER_SENSITIVE : 0) | (kind << KIND_SHIFT));
    set(member, "clazz", CLASS, vm.mirrorOf(holder));
    set(member, "method", `L${RESOLVED};`, resolved);
  }

  function resolveMethod(member: JavaObject, caller: Reference, mode: number, flags: number, name: string): JavaObject | Task<never> {
    const refc = vm.mirroredName(get(member, "clazz", CLASS) as JavaObject);
    const wanted = (flags >>> KIND_SHIFT) & 0xf;
    if (refc === METHOD_HANDLE && INLINE_CALLS.includes(name)) {
      const file = vm.classFile(refc)!;
      const method = file.methods.find((each) => each.name === name)!;
      fillMethod(member, refc, file, method, wanted);
      return member;
    }
    const descriptor = methodDescriptor(get(member, "type", OBJECT) as JavaObject);
    const start = refc.startsWith("[") ? "java/lang/Object" : refc;
    const found = vm.findMethod(start, name, descriptor);
    if (!found || (name === "<init>" && found.owner.name !== refc)) {
      return vm.throwNew("java/lang/NoSuchMethodError", sourceMethod(refc, name, descriptor));
    }
    const { owner, method } = found;
    const shown = sourceMethod(owner.name, name, descriptor);
    if (caller && mode !== TRUSTED) {
      const from = vm.mirroredName(caller);
      if (!canAccess(from, owner.name, method.flags)) {
        const access = method.flags & ACC_PRIVATE ? "private " : method.flags & ACC_PROTECTED ? "protected " : "";
        return vm.throwNew(
          "java/lang/IllegalAccessError",
          `class ${external(from)} tried to access ${access}method ${shown} (${vm.describeModules(from, owner.name)})`,
        );
      }
    }
    const isStatic = (method.flags & ACC_STATIC) !== 0;
    if (isStatic !== (wanted === KIND.invokeStatic)) {
      return vm.throwNew(
        "java/lang/IncompatibleClassChangeError",
        isStatic ? `Expected instance not static method ${shown}` : `Expected static method ${shown}`,
      );
    }
    fillMethod(member, start, owner, method, wanted);
    return member;
  }

  function fillField(member: JavaObject, owner: ClassFile, field: ClassFile["fields"][number], isSetter: boolean): void {
    const kind = (field.flags & ACC_STATIC ? KIND.getStatic : KIND.getField) + (isSetter ? 2 : 0);
    const trusted = isTrustedFinal(owner, field) ? TRUSTED_FINAL : 0;
    set(member, "flags", "I", (field.flags & FIELD_MODIFIERS) | IS_FIELD | trusted | (kind << KIND_SHIFT));
    set(member, "clazz", CLASS, vm.mirrorOf(owner.name));
  }

  function resolveField(member: JavaObject, flags: number, name: string): JavaObject | Task<never> {
    const refc = vm.mirroredName(get(member, "clazz", CLASS) as JavaObject);
    const descriptor = descriptorOf(get(member, "type", OBJECT) as JavaObject);
    const found = vm.findField(refc, name, descriptor);
    if (!found) {
      return vm.throwNew(
        "java/lang/NoSuchFieldError", `Class ${external(refc)} does not have member field '${sourceType(descriptor)} ${name}'`,
      );
    }
    fillField(member, found.owner, found.field, ((flags >>> KIND_SHIFT) & 0xf) > KIND.getStatic);
    return member;
  }

  const setTarget = (site: JavaObject, target: JavaObject) =>
    vm.setField(site, "java/lang/invoke/CallSite", "target", "Ljava/lang/invoke/MethodHandle;", target);

  return {
    ...reflectiveErrors(vm),
    [`${NATIVES}.registerNatives()V`]: () => {},
    [`${NATIVES}.resolve(${MEMBER}${CLASS}IZ)${MEMBER}`]: function* (
      member: JavaObject, caller: Reference, mode: number, isSpeculative: number,
    ): Task<Reference> {
      const flags = get(member, "flags", "I") as number;
      const name = vm.text(get(member, "name", STRING) as JavaObject)!;
      const result = flags & IS_FIELD ? resolveField(member, flags, name) : resolveMethod(member, caller, mode, flags, name);
      if (!isTask(result)) return result;
      try {
        return yield* result;
      } catch (error) {
        if (isSpeculative && error instanceof Thrown) return null;
        throw error;
      }
    },
    [`${NATIVES}.init(${MEMBER}${OBJECT})V`]: (member: JavaObject, reflected: JavaObject) => {
      const kind = vm.classNameOf(reflected);
      const className = vm.mirroredName(vm.getField(reflected, kind, "clazz", CLASS) as JavaObject);
      const slot = vm.getField(reflected, kind, "slot", "I") as number;
      const file = vm.classFile(className)!;
      if (kind === "java/lang/reflect/Field") return fillField(member, file, file.fields[slot]!, false);
      fillMethod(member, className, file, file.methods[slot]!, file.flags & ACC_INTERFACE ? KIND.invokeInterface : KIND.invokeVirtual);
    },
    [`${NATIVES}.setCallSiteTargetNormal(Ljava/lang/invoke/CallSite;Ljava/lang/invoke/MethodHandle;)V`]: setTarget,
    [`${NATIVES}.setCallSiteTargetVolatile(Ljava/lang/invoke/CallSite;Ljava/lang/invoke/MethodHandle;)V`]: setTarget,
    "java/lang/ClassLoader.defineClass0(Ljava/lang/ClassLoader;Ljava/lang/Class;Ljava/lang/String;[BIILjava/security/ProtectionDomain;ZILjava/lang/Object;)Ljava/lang/Class;":
      function* (
        loader: Reference, lookup: JavaObject, _name: Reference, bytes: JavaObject, offset: number, length: number,
        domain: Reference, initialize: number, flags: number, classData: Reference,
      ): Task<JavaObject> {
        const contents = bytesOf(vm, bytes, offset, length);
        const host = vm.mirroredName(lookup);
        const name = flags & HIDDEN_CLASS
          ? vm.defineHiddenClass(contents, host, (flags & NESTMATE_CLASS) !== 0)
          : yield* vm.defineClass(contents, loader);
        const mirror = vm.mirrorOf(name);
        vm.setField(mirror, "java/lang/Class", "classData", OBJECT, classData);
        vm.setField(mirror, "java/lang/Class", "protectionDomain", "Ljava/security/ProtectionDomain;", domain);
        if (initialize) yield* vm.initialize(name);
        return mirror;
      },
  };
}

