// jdk.internal.misc.Unsafeのnativeメソッド。フィールドと配列の要素を、番号で読み書きする。
//
// フィールドの番号は、問い合わせた順に付ける。どのクラスのフィールドとも重ならず、間を8つずつ空ける。
// 配列の番号は、本物と同じく「先頭の位置＋添字×要素の大きさ」で表す。オブジェクトがnullなら、Javaのオブジェクトの外のメモリを指す。
// スレッドが1つなので、volatileの読み書きは普通の読み書きと同じで、比較と交換は途中で割り込まれない。

import { ACC_STATIC, type Field } from "../classfile/parser.ts";
import { elementOf, type Element } from "../translate/types.ts";
import type { JavaObject } from "./heap.ts";
import { PRIMITIVES, type FieldAccessor, type NativeAccess, type Natives } from "./natives.ts";
import { FIELD_MODIFIERS, isTrustedFinal, reflectedField } from "./reflection.ts";
import type { Reference, Task } from "./tasks.ts";

const ARRAY_BASE = 16;
const SCALES: Record<Element, number> = { B: 1, S: 2, C: 2, I: 4, J: 8, F: 4, D: 8, L: 4 };
/** nullを有効なアドレスと間違えないように、0は使わない */
const FIRST_ADDRESS = 64;

const UNSAFE = "jdk/internal/misc/Unsafe";
/** メソッドの名前の一部と、型の記述子 */
const TYPES = {
  Boolean: "Z", Byte: "B", Short: "S", Char: "C", Int: "I", Long: "J", Float: "F", Double: "D", Reference: "Ljava/lang/Object;",
} as const;
const MEMBER_NAME = "java/lang/invoke/MemberName";
/** MemberName.flagsの意味 (java.lang.invoke.MethodHandleNatives.Constants) */
const MEMBER_IS_FIELD = 0x00040000;
const MEMBER_TRUSTED_FINAL = 0x00200000;
const REFERENCE_KIND_SHIFT = 24;

/** 記述子から、mirroredNameと同じ形の名前を求める */
const typeName = (descriptor: string) => PRIMITIVES[descriptor] ?? descriptor.replace(/^L(.*);$/, "$1");
const sizeOf = (descriptor: string) => SCALES[elementOf(descriptor)];

const scratch = new DataView(new ArrayBuffer(8));
function decode(view: DataView, at: number, descriptor: string): unknown {
  switch (descriptor) {
    case "Z": case "B": return view.getInt8(at);
    case "S": return view.getInt16(at, true);
    case "C": return view.getUint16(at, true);
    case "I": return view.getInt32(at, true);
    case "J": return view.getBigInt64(at, true);
    case "F": return view.getFloat32(at, true);
    case "D": return view.getFloat64(at, true);
  }
  throw new Error(`バイト列にできない型${descriptor}`);
}
function encode(view: DataView, at: number, descriptor: string, value: any): void {
  switch (descriptor) {
    case "Z": case "B": return view.setInt8(at, value);
    case "S": case "C": return view.setInt16(at, value, true);
    case "I": return view.setInt32(at, value, true);
    case "J": return view.setBigInt64(at, value, true);
    case "F": return view.setFloat32(at, value, true);
    case "D": return view.setFloat64(at, value, true);
  }
  throw new Error(`バイト列にできない型${descriptor}`);
}

/** Javaのオブジェクトの外のメモリ */
class Memory {
  #view = new DataView(new ArrayBuffer(65536));
  #end = FIRST_ADDRESS;
  readonly #sizes = new Map<number, number>();
  /** 返された領域。同じ大きさの確保で使い回す */
  readonly #free = new Map<number, number[]>();

  allocate(bytes: number): number {
    const size = Math.max(16, (bytes + 15) & ~15);
    let address = this.#free.get(size)?.pop();
    if (address === undefined) {
      address = this.#end;
      this.#end += size;
      if (this.#end > this.#view.byteLength) {
        const grown = new Uint8Array(Math.max(2 * this.#view.byteLength, this.#end));
        grown.set(new Uint8Array(this.#view.buffer));
        this.#view = new DataView(grown.buffer);
      }
    }
    this.#sizes.set(address, size);
    return address;
  }

  free(address: number): void {
    const size = this.sizeOf(address);
    this.#sizes.delete(address);
    const list = this.#free.get(size);
    if (list) list.push(address);
    else this.#free.set(size, [address]);
  }

  sizeOf(address: number): number {
    const size = this.#sizes.get(address);
    if (size === undefined) throw new Error(`確保していないメモリ${address}`);
    return size;
  }

  get view(): DataView {
    return this.#view;
  }
}

export function unsafeNatives(vm: NativeAccess): Natives {
  const memory = new Memory();
  const fields: FieldAccessor[] = [];
  const offsets = new Map<string, number>();
  let threadIds: number | undefined;

  function fieldAt(offset: number): { field: FieldAccessor; within: number } {
    const field = fields[Math.floor((offset - ARRAY_BASE) / 8)];
    if (!field) throw new Error(`Unsafeの番号${offset}に当たるフィールドがない`);
    return { field, within: (offset - ARRAY_BASE) % 8 };
  }
  const elementOfArray = (object: JavaObject): Element | undefined => {
    const name = vm.classNameOf(object);
    return name.startsWith("[") ? elementOf(name.slice(1)) : undefined;
  };

  /** 要素やフィールドの大きさと合わない読み書きは、1バイトずつ行う */
  function readByte(object: Reference, offset: number): number {
    if (object === null) return memory.view.getUint8(offset);
    const element = elementOfArray(object);
    if (element === "L") throw new Error("参照の配列はバイト列として読めない");
    if (element) {
      const size = SCALES[element];
      const at = offset - ARRAY_BASE;
      encode(scratch, 0, element, vm.element(object, Math.floor(at / size)));
      return scratch.getUint8(at % size);
    }
    const { field, within } = fieldAt(offset);
    // 幅の狭いフィールドの後ろには、何も入っていない
    if (within >= sizeOf(field.descriptor)) return 0;
    encode(scratch, 0, field.descriptor, field.get(object));
    return scratch.getUint8(within);
  }
  function writeByte(object: Reference, offset: number, value: number): void {
    if (object === null) return memory.view.setUint8(offset, value);
    const element = elementOfArray(object);
    if (element === "L") throw new Error("参照の配列にバイト列は書けない");
    if (element) {
      const size = SCALES[element];
      const at = offset - ARRAY_BASE;
      const index = Math.floor(at / size);
      encode(scratch, 0, element, vm.element(object, index));
      scratch.setUint8(at % size, value);
      return vm.setElement(object, index, decode(scratch, 0, element));
    }
    const { field, within } = fieldAt(offset);
    if (within >= sizeOf(field.descriptor)) return;
    encode(scratch, 0, field.descriptor, field.get(object));
    scratch.setUint8(within, value);
    field.set(object, decode(scratch, 0, field.descriptor));
  }

  /** 要素やフィールド1つとちょうど重なるなら、その読み書きの方法を返す */
  function exact(object: JavaObject, offset: number, descriptor: string) {
    const element = elementOfArray(object);
    const wanted = elementOf(descriptor);
    if (element) {
      const index = (offset - ARRAY_BASE) / SCALES[element];
      if (element !== wanted || !Number.isInteger(index)) return undefined;
      return { get: () => vm.element(object, index), set: (value: unknown) => vm.setElement(object, index, value) };
    }
    const { field, within } = fieldAt(offset);
    if (elementOf(field.descriptor) !== wanted || within !== 0) return undefined;
    return { get: () => field.get(object), set: (value: unknown) => field.set(object, value) };
  }

  function read(object: Reference, at: bigint, descriptor: string): unknown {
    const offset = Number(at);
    if (object === null) return decode(memory.view, offset, descriptor);
    const place = exact(object, offset, descriptor);
    if (place) return place.get();
    const bytes = Array.from({ length: sizeOf(descriptor) }, (_, i) => readByte(object, offset + i));
    bytes.forEach((byte, i) => scratch.setUint8(i, byte));
    return decode(scratch, 0, descriptor);
  }
  function write(object: Reference, at: bigint, descriptor: string, value: unknown): void {
    const offset = Number(at);
    if (object === null) return encode(memory.view, offset, descriptor, value);
    const place = exact(object, offset, descriptor);
    if (place) return place.set(value);
    encode(scratch, 0, descriptor, value);
    const bytes = Array.from({ length: sizeOf(descriptor) }, (_, i) => scratch.getUint8(i));
    bytes.forEach((byte, i) => writeByte(object, offset + i, byte));
  }

  function copy(from: Reference, fromOffset: number, to: Reference, toOffset: number, count: number, swap: number): void {
    const bytes = Array.from({ length: count }, (_, i) => readByte(from, fromOffset + (swap > 1 ? i - (i % swap) + swap - 1 - (i % swap) : i)));
    bytes.forEach((byte, i) => writeByte(to, toOffset + i, byte));
  }

  function offsetOf(className: string, field: Field): bigint {
    const key = `${className}.${field.name} ${field.descriptor}`;
    let offset = offsets.get(key);
    if (offset === undefined) offsets.set(key, (offset = ARRAY_BASE + 8 * (fields.push(vm.accessField(className, field)) - 1)));
    return BigInt(offset);
  }
  function offsetOfReflected(object: JavaObject): bigint {
    const { className, field } = reflectedField(vm, object);
    return offsetOf(className, field);
  }

  /** java.lang.invoke.MemberNameが表すフィールドを探し、見つかったクラスとフラグを書き込む */
  function resolveMember(member: JavaObject): JavaObject | Task<never> {
    const get = (name: string, descriptor: string) => vm.getField(member, MEMBER_NAME, name, descriptor);
    const flags = get("flags", "I") as number;
    const name = vm.text(get("name", "Ljava/lang/String;") as JavaObject)!;
    if (!(flags & MEMBER_IS_FIELD)) return vm.unimplemented("java/lang/invoke/MethodHandleNatives", "resolve", `メソッド${name}のメソッドハンドル`);
    const type = vm.mirroredName(get("type", "Ljava/lang/Object;") as JavaObject);
    const primitive = Object.keys(PRIMITIVES).find((key) => PRIMITIVES[key] === type);
    const descriptor = primitive ?? (type.startsWith("[") ? type : `L${type};`);
    const found = vm.findField(vm.mirroredName(get("clazz", "Ljava/lang/Class;") as JavaObject), name, descriptor);
    if (!found) return vm.throwNew("java/lang/NoSuchFieldError", name);
    const { owner, field } = found;
    const isSetter = ((flags >>> REFERENCE_KIND_SHIFT) & 0xf) > 2;
    const kind = (field.flags & ACC_STATIC ? 2 : 1) + (isSetter ? 2 : 0);
    const trusted = isTrustedFinal(owner, field) ? MEMBER_TRUSTED_FINAL : 0;
    const resolved = (field.flags & FIELD_MODIFIERS) | MEMBER_IS_FIELD | trusted | (kind << REFERENCE_KIND_SHIFT);
    vm.setField(member, MEMBER_NAME, "flags", "I", resolved);
    vm.setField(member, MEMBER_NAME, "clazz", "Ljava/lang/Class;", vm.mirrorOf(owner.name));
    return member;
  }
  function offsetOfMember(member: JavaObject): bigint {
    const get = (name: string, descriptor: string) => vm.getField(member, MEMBER_NAME, name, descriptor) as JavaObject;
    const className = vm.mirroredName(get("clazz", "Ljava/lang/Class;"));
    const name = vm.text(get("name", "Ljava/lang/String;"));
    const type = vm.mirroredName(get("type", "Ljava/lang/Object;"));
    const field = vm.classFile(className)!.fields.find((each) => each.name === name && typeName(each.descriptor) === type);
    return offsetOf(className, field!);
  }

  const O = "Ljava/lang/Object;";
  const natives: Natives = {
    "registerNatives()V": () => {},
    "fullFence()V": () => {},
    [`arrayBaseOffset0(Ljava/lang/Class;)I`]: () => ARRAY_BASE,
    [`arrayIndexScale0(Ljava/lang/Class;)I`]: (_: unknown, type: JavaObject) => SCALES[elementOf(vm.mirroredName(type).slice(1))],
    "objectFieldOffset1(Ljava/lang/Class;Ljava/lang/String;)J": (_: unknown, type: JavaObject, name: JavaObject) => {
      const className = vm.mirroredName(type);
      const field = vm.classFile(className)?.fields.find((each) => each.name === vm.text(name) && !(each.flags & ACC_STATIC));
      return field ? offsetOf(className, field) : vm.throwNew("java/lang/InternalError", vm.text(name));
    },
    "objectFieldOffset0(Ljava/lang/reflect/Field;)J": (_: unknown, object: JavaObject) => offsetOfReflected(object),
    "staticFieldOffset0(Ljava/lang/reflect/Field;)J": (_: unknown, object: JavaObject) => offsetOfReflected(object),
    // 番号だけでフィールドが決まるので、オブジェクトは何でもよい
    "staticFieldBase0(Ljava/lang/reflect/Field;)Ljava/lang/Object;": (_: unknown, object: JavaObject) =>
      vm.mirrorOf(reflectedField(vm, object).className),
    "allocateMemory0(J)J": (_: unknown, bytes: bigint) => BigInt(memory.allocate(Number(bytes))),
    "reallocateMemory0(JJ)J": (_: unknown, address: bigint, bytes: bigint) => {
      const moved = memory.allocate(Number(bytes));
      const count = Math.min(memory.sizeOf(Number(address)), Number(bytes));
      copy(null, Number(address), null, moved, count, 1);
      memory.free(Number(address));
      return BigInt(moved);
    },
    "freeMemory0(J)V": (_: unknown, address: bigint) => memory.free(Number(address)),
    [`setMemory0(${O}JJB)V`]: (_: unknown, object: Reference, offset: bigint, count: bigint, value: number) => {
      for (let i = 0; i < Number(count); i++) writeByte(object, Number(offset) + i, value & 0xff);
    },
    [`copyMemory0(${O}J${O}JJ)V`]: (_: unknown, from: Reference, fromOffset: bigint, to: Reference, toOffset: bigint, count: bigint) =>
      copy(from, Number(fromOffset), to, Number(toOffset), Number(count), 1),
    [`copySwapMemory0(${O}J${O}JJJ)V`]: (
      _: unknown, from: Reference, fromOffset: bigint, to: Reference, toOffset: bigint, count: bigint, size: bigint,
    ) => copy(from, Number(fromOffset), to, Number(toOffset), Number(count), Number(size)),
    "shouldBeInitialized0(Ljava/lang/Class;)Z": (_: unknown, type: JavaObject) => Number(!vm.isInitialized(vm.mirroredName(type))),
    "ensureClassInitialized0(Ljava/lang/Class;)V": (_: unknown, type: JavaObject): Task<void> => vm.initialize(vm.mirroredName(type)),
  };
  for (const [name, type] of Object.entries(TYPES)) {
    for (const suffix of ["", "Volatile"]) {
      natives[`get${name}${suffix}(${O}J)${type}`] = (_: unknown, object: Reference, offset: bigint) => read(object, offset, type);
      natives[`put${name}${suffix}(${O}J${type})V`] = (_: unknown, object: Reference, offset: bigint, value: unknown) =>
        write(object, offset, type, value);
    }
  }
  for (const name of ["Int", "Long", "Reference"] as const) {
    const type = TYPES[name];
    const exchange = (_: unknown, object: Reference, offset: bigint, expected: unknown, value: unknown) => {
      const before = read(object, offset, type);
      if (before === expected) write(object, offset, type, value);
      return before;
    };
    natives[`compareAndExchange${name}(${O}J${type}${type})${type}`] = exchange;
    natives[`compareAndSet${name}(${O}J${type}${type})Z`] = (self, object, offset, expected, value) =>
      Number(exchange(self, object, offset, expected, value) === expected);
  }
  return {
    ...Object.fromEntries(Object.entries(natives).map(([key, native]) => [`${UNSAFE}.${key}`, native])),
    "java/lang/invoke/MethodHandleNatives.registerNatives()V": () => {},
    "java/lang/invoke/MethodHandleNatives.resolve(Ljava/lang/invoke/MemberName;Ljava/lang/Class;IZ)Ljava/lang/invoke/MemberName;": resolveMember,
    "java/lang/invoke/MethodHandleNatives.objectFieldOffset(Ljava/lang/invoke/MemberName;)J": offsetOfMember,
    "java/lang/invoke/MethodHandleNatives.staticFieldOffset(Ljava/lang/invoke/MemberName;)J": offsetOfMember,
    "java/lang/invoke/MethodHandleNatives.staticFieldBase(Ljava/lang/invoke/MemberName;)Ljava/lang/Object;": (member: JavaObject) =>
      vm.getField(member, MEMBER_NAME, "clazz", "Ljava/lang/Class;"),
    // スレッドの番号は、Unsafeで読み書きするメモリに置く。最初のスレッドは3番 (Thread.PRIMORDIAL_TID)
    "java/lang/Thread.getNextThreadIdOffset()J": () => {
      if (threadIds === undefined) {
        threadIds = memory.allocate(8);
        memory.view.setBigInt64(threadIds, 4n, true);
      }
      return BigInt(threadIds);
    },
  };
}
