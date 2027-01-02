// 引数と戻り値の型が実行時まで決まらないメソッドの呼び出し。リフレクションのnativeメソッドが使う。
//
// JavaScriptから直接呼ぶと、その先で中断できない。そこで、型の並びごとに小さなWasmの関数を作り、タスクに呼ばせる。
// この関数は、引数をJavaScriptから1つずつ受け取り、メソッドを呼び、戻り値をJavaScriptに渡す。

import {
  ACC_ABSTRACT, ACC_INTERFACE, ACC_STATIC, parseDescriptor, type Method,
} from "../classfile/parser.ts";
import { defineSharedTypes, kindOf, nullableObject, wasmType, type Kind } from "../translate/types.ts";
import { ModuleBuilder, op, t } from "../wasm/encoder.ts";
import type { JavaFunction, JavaObject } from "./heap.ts";
import { external, PRIMITIVES, type NativeAccess, type Natives } from "./natives.ts";
import { call, Thrown, type Reference, type Task } from "./tasks.ts";

/** 数値の型の記述子から、値を入れるクラスへの対応 */
const BOXES: Record<string, string> = {
  B: "java/lang/Byte", C: "java/lang/Character", D: "java/lang/Double", F: "java/lang/Float",
  I: "java/lang/Integer", J: "java/lang/Long", S: "java/lang/Short", Z: "java/lang/Boolean",
};
/** 値を失わずに変換できる型 (Java言語仕様 5.1.2) */
const WIDENING: Record<string, string> = { B: "SIJFD", S: "IJFD", C: "IJFD", I: "JFD", J: "FD", F: "D" };

export function box(vm: NativeAccess, descriptor: string, value: unknown): JavaObject {
  const object = vm.allocate(BOXES[descriptor]!);
  vm.setField(object, BOXES[descriptor]!, "value", descriptor, value);
  return object;
}

/** 箱から、指定した型の値を出す。変換できなければundefined */
export function unbox(vm: NativeAccess, object: Reference, descriptor: string): unknown {
  const name = object && vm.classNameOf(object);
  const from = Object.keys(BOXES).find((key) => BOXES[key] === name);
  if (!from) return undefined;
  return convert(vm.getField(object!, name!, "value", from) as number | bigint, from, descriptor);
}

/** 基本型の値を、同じか広い型に変える。変換できなければundefined */
export function convert(value: number | bigint, from: string, descriptor: string): number | bigint | undefined {
  if (from !== descriptor && !WIDENING[from]?.includes(descriptor)) return undefined;
  if (kindOf(from) === kindOf(descriptor)) return value;
  if (kindOf(descriptor) === "l") return BigInt(value);
  return typeof value === "bigint" && descriptor === "F" ? floatOf(value) : Number(value);
}

/** 一番近いfloat。doubleを経由しても2回丸めないように、端数があったことを、残す桁の一番下に書いておく */
function floatOf(value: bigint): number {
  if (BigInt(Number(value)) === value) return Math.fround(Number(value));
  return Math.fround(Number((value & ~0x3ffn) | ((value & 0x3ffn) === 0n ? 0n : 0x400n)));
}

/** 型の並びを問わず、メソッドを呼ぶ */
export class Invoker {
  readonly #adapters = new Map<string, JavaFunction>();
  /** 呼び出し中のメソッドと引数。Wasmの関数が始まってすぐに読むので、1つあれば足りる */
  #method: JavaFunction | undefined;
  #args: readonly unknown[] = [];
  #result: unknown;

  /** kindsはthisを含む引数の種類。戻り値がなければundefined */
  *invoke(method: JavaFunction, kinds: readonly Kind[], result: Kind | undefined, args: readonly unknown[]): Task<unknown> {
    const key = `${kinds.join("")}${result ?? "V"}`;
    let adapter = this.#adapters.get(key);
    if (!adapter) this.#adapters.set(key, (adapter = this.#build(kinds, result)));
    this.#method = method;
    this.#args = args;
    this.#result = undefined;
    yield call(adapter, "V");
    return this.#result;
  }

  #build(kinds: readonly Kind[], result: Kind | undefined): JavaFunction {
    const m = new ModuleBuilder();
    defineSharedTypes(m);
    const typeOf = (kind: Kind) => (kind === "a" ? nullableObject : wasmType[kind]);
    const method = m.importFunc("invoke", "method", m.func([], [t.funcref]));
    const readers = new Map([...new Set(kinds)].map((kind) => [kind, m.importFunc("invoke", "argument", m.func([t.i32], [typeOf(kind)]))]));
    const give = result && m.importFunc("invoke", "give", m.func([typeOf(result)], []));
    const type = m.func(kinds.map(typeOf), result ? [typeOf(result)] : []);
    const index = m.define(m.func([], []), [], [
      ...kinds.flatMap((kind, i) => [...op.i32Const(i), ...op.call(readers.get(kind)!)]),
      ...op.call(method), ...op.refCast(type), ...op.callRef(type),
      ...(give === undefined ? [] : op.call(give)),
    ]);
    m.exportFunc("call", index);
    const imports = {
      method: () => this.#method,
      argument: (i: number) => this.#args[i],
      give: (value: unknown) => void (this.#result = value),
    };
    return new WebAssembly.Instance(new WebAssembly.Module(m.build()), { invoke: imports as {} }).exports.call as JavaFunction;
  }
}

/** java.lang.reflect.MethodとConstructorを、JVMが直接呼ぶ。java.lang.invokeの準備ができるまでは、java.baseがこちらを使う */
export function invokeNatives(vm: NativeAccess): Natives {
  const METHOD = "java/lang/reflect/Method";
  const CONSTRUCTOR = "java/lang/reflect/Constructor";
  const THROWABLE = "Ljava/lang/Throwable;";

  function* invoke(className: string, method: Method, receiver: Reference, args: Reference): Task<Reference> {
    const { params, result } = parseDescriptor(method.descriptor);
    const given = Array.from({ length: args ? vm.arrayLength(args) : 0 }, (_, i) => vm.arrayItem(args!, i));
    const wrong = (message: string) => vm.throwNew("java/lang/IllegalArgumentException", message);
    if (given.length !== params.length) return yield* wrong("wrong number of arguments");
    const values: unknown[] = [];
    for (const [i, param] of params.entries()) {
      const object = given[i]!;
      if (PRIMITIVES[param]) {
        const value = unbox(vm, object, param);
        if (value === undefined) return yield* wrong("argument type mismatch");
        values.push(value);
      } else {
        const name = param.startsWith("[") ? param : param.slice(1, -1);
        if (object !== null && !vm.isSubclass(vm.classNameOf(object), name)) return yield* wrong("argument type mismatch");
        values.push(object);
      }
    }
    const isStatic = (method.flags & ACC_STATIC) !== 0;
    if (!isStatic) values.unshift(receiver);
    const kinds: Kind[] = [...(isStatic ? [] : ["a" as const]), ...params.map(kindOf)];
    const target = vm.selectMethod(className, method, isStatic || method.name === "<init>" ? null : receiver);
    try {
      const value = yield* vm.invokeAny(target, kinds, result === "V" ? undefined : kindOf(result), values);
      return result === "V" ? null : PRIMITIVES[result] ? box(vm, result, value) : (value as Reference);
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      const wrapped = yield* vm.construct("java/lang/reflect/InvocationTargetException", `(${THROWABLE})V`, error.object);
      throw new Thrown(wrapped);
    }
  }
  const reflected = (object: JavaObject, kind: string) => {
    const className = vm.mirroredName(vm.getField(object, kind, "clazz", "Ljava/lang/Class;") as JavaObject);
    return { className, method: vm.classFile(className)!.methods[vm.getField(object, kind, "slot", "I") as number]! };
  };

  return {
    "jdk/internal/reflect/DirectMethodHandleAccessor$NativeAccessor.invoke0(Ljava/lang/reflect/Method;Ljava/lang/Object;[Ljava/lang/Object;)Ljava/lang/Object;":
      function* (object: JavaObject, receiver: Reference, args: Reference): Task<Reference> {
        const { className, method } = reflected(object, METHOD);
        if (method.flags & ACC_STATIC) yield* vm.initialize(className);
        else if (receiver === null) return yield* vm.throwNew("java/lang/NullPointerException", null);
        else if (!vm.isSubclass(vm.classNameOf(receiver), className)) {
          return yield* vm.throwNew("java/lang/IllegalArgumentException", "object is not an instance of declaring class");
        }
        return yield* invoke(className, method, receiver, args);
      },
    "jdk/internal/reflect/DirectConstructorHandleAccessor$NativeAccessor.newInstance0(Ljava/lang/reflect/Constructor;[Ljava/lang/Object;)Ljava/lang/Object;":
      function* (object: JavaObject, args: Reference): Task<JavaObject> {
        const { className, method } = reflected(object, CONSTRUCTOR);
        if (vm.classFile(className)!.flags & (ACC_ABSTRACT | ACC_INTERFACE)) {
          return yield* vm.throwNew("java/lang/InstantiationException", external(className));
        }
        yield* vm.initialize(className);
        const created = vm.allocate(className);
        yield* invoke(className, method, created, args);
        return created;
      },
  };
}
