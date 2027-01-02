// java.lang.reflect.Arrayのnativeメソッド。配列の要素を、型を問わずに読み書きする。

import type { JavaObject } from "./heap.ts";
import { box, convert, unbox } from "./invoke.ts";
import { PRIMITIVES, type NativeAccess, type Natives } from "./natives.ts";
import type { Reference, Task } from "./tasks.ts";

const ARRAY = "java/lang/reflect/Array";
const OBJECT = "Ljava/lang/Object;";
/** classファイルの形式で決まっている、配列の次元の上限 */
const MAX_DIMENSIONS = 255;
const ACCESSORS = { Boolean: "Z", Byte: "B", Char: "C", Short: "S", Int: "I", Long: "J", Float: "F", Double: "D" };

export function arrayNatives(vm: NativeAccess): Natives {
  const illegal = (message: string | null) => vm.throwNew("java/lang/IllegalArgumentException", message);

  /** 配列の要素の型を、記述子で返す */
  function* elementType(array: Reference): Task<string> {
    if (array === null) return yield* vm.throwNew("java/lang/NullPointerException", null);
    const name = vm.classNameOf(array);
    return name.startsWith("[") ? name.slice(1) : yield* illegal("Argument is not an array");
  }
  function* primitiveType(array: Reference): Task<string> {
    const type = yield* elementType(array);
    return PRIMITIVES[type] ? type : yield* illegal("Argument is not an array of primitive type");
  }
  function* checkIndex(array: JavaObject, index: number): Task<void> {
    if (index < 0 || index >= vm.arrayLength(array)) yield* vm.throwNew("java/lang/ArrayIndexOutOfBoundsException", null);
  }

  /** 要素の型の配列の名前。voidの配列と、次元が多すぎる配列は作れない */
  function* arrayOf(component: Reference, dimensions: number): Task<string> {
    if (component === null) return yield* vm.throwNew("java/lang/NullPointerException", null);
    const descriptor = vm.descriptorOf(component);
    const depth = /^\[*/.exec(descriptor)![0].length + dimensions;
    if (descriptor === "V" || depth > MAX_DIMENSIONS) return yield* illegal(null);
    return "[".repeat(dimensions) + descriptor;
  }
  function* checkLength(length: number): Task<void> {
    if (length < 0) yield* vm.throwNew("java/lang/NegativeArraySizeException", String(length));
  }

  function makeMany(name: string, [length, ...rest]: number[]): JavaObject {
    const array = vm.newArray(name, length!);
    if (rest.length > 0) for (let i = 0; i < length!; i++) vm.setElement(array, i, makeMany(name.slice(1), rest));
    return array;
  }

  const accessors = Object.entries(ACCESSORS).flatMap(([name, wanted]) => [
    [`${ARRAY}.get${name}(${OBJECT}I)${wanted}`, function* (array: Reference, index: number): Task<unknown> {
      const type = yield* primitiveType(array);
      yield* checkIndex(array!, index);
      return convert(vm.element(array!, index) as number | bigint, type, wanted) ?? (yield* illegal("argument type mismatch"));
    }],
    [`${ARRAY}.set${name}(${OBJECT}I${wanted})V`, function* (array: Reference, index: number, value: number | bigint): Task<void> {
      const type = yield* primitiveType(array);
      yield* checkIndex(array!, index);
      vm.setElement(array!, index, convert(value, wanted, type) ?? (yield* illegal("argument type mismatch")));
    }],
  ]);

  return {
    ...Object.fromEntries(accessors),
    [`${ARRAY}.getLength(${OBJECT})I`]: function* (array: Reference): Task<number> {
      yield* elementType(array);
      return vm.arrayLength(array!);
    },
    [`${ARRAY}.get(${OBJECT}I)${OBJECT}`]: function* (array: Reference, index: number): Task<Reference> {
      const type = yield* elementType(array);
      yield* checkIndex(array!, index);
      return PRIMITIVES[type] ? box(vm, type, vm.element(array!, index)) : vm.arrayItem(array!, index);
    },
    [`${ARRAY}.set(${OBJECT}I${OBJECT})V`]: function* (array: Reference, index: number, value: Reference): Task<void> {
      const type = yield* elementType(array);
      yield* checkIndex(array!, index);
      if (PRIMITIVES[type]) {
        vm.setElement(array!, index, unbox(vm, value, type) ?? (yield* illegal(value === null ? null : "argument type mismatch")));
        return;
      }
      const wanted = type.startsWith("[") ? type : type.slice(1, -1);
      if (value !== null && !vm.isSubclass(vm.classNameOf(value), wanted)) yield* illegal("array element type mismatch");
      vm.setElement(array!, index, value);
    },
    [`${ARRAY}.newArray(Ljava/lang/Class;I)${OBJECT}`]: function* (component: Reference, length: number): Task<JavaObject> {
      const name = yield* arrayOf(component, 1);
      yield* checkLength(length);
      return vm.newArray(name, length);
    },
    [`${ARRAY}.multiNewArray(Ljava/lang/Class;[I)${OBJECT}`]: function* (component: Reference, lengths: Reference): Task<JavaObject> {
      if (component === null || lengths === null) return yield* vm.throwNew("java/lang/NullPointerException", null);
      const wanted = Array.from({ length: vm.arrayLength(lengths) }, (_, i) => vm.element(lengths, i) as number);
      if (wanted.length === 0) return yield* illegal(null);
      const name = yield* arrayOf(component, wanted.length);
      for (const length of wanted) yield* checkLength(length);
      return makeMany(name, wanted);
    },
  };
}
