// フィールドの配置。クラスの親の鎖だけから決まるので、どのモジュールで計算しても同じになる。

import { ACC_STATIC, type ClassFile, type Field, type MemberRef } from "../classfile/parser.ts";
import { ModuleBuilder, op, structType, type Bytes } from "../wasm/encoder.ts";
import { UnimplementedError } from "./method.ts";
import {
  defineSharedTypes,
  HEADER,
  HEADER_SIZE,
  kindOf,
  nullableObject,
  OBJECT,
  signOf,
  storageOf,
  wasmType,
} from "./types.ts";

/** 名前からクラスを探す。なければ例外を投げる */
export type FindClass = (name: string) => ClassFile;

const isStatic = (field: Field) => (field.flags & ACC_STATIC) !== 0;
export const staticFields = (file: ClassFile): Field[] => file.fields.filter(isStatic);
const ownFields = (file: ClassFile) => file.fields.filter((field) => !isStatic(field));

/** JVM仕様 5.4.3.2 の順で探す */
export function findField(find: FindClass, target: MemberRef): { owner: ClassFile; field: Field } | undefined {
  const search = (name: string): { owner: ClassFile; field: Field } | undefined => {
    const owner = find(name);
    const field = owner.fields.find((f) => f.name === target.name && f.descriptor === target.descriptor);
    if (field) return { owner, field };
    for (const parent of owner.interfaces) {
      const found = search(parent);
      if (found) return found;
    }
    return owner.superName === null ? undefined : search(owner.superName);
  };
  return search(target.className);
}

/** WebAssemblyの実装が許す、型の継承の深さ */
const MAX_DEPTH = 63;

interface Instance {
  type: number;
  /** ヘッダを含むフィールドの数 */
  size: number;
  /** 型の継承の深さ。フィールドを足さないクラスは、親と同じ型を使うので数えない */
  depth: number;
}

/** モジュールの中で使う、クラスごとの構造体の型 */
export class Layouts {
  readonly #m: ModuleBuilder;
  readonly #find: FindClass;
  readonly #types = new Map<string, number>();
  /** インスタンスの型ごとの、ヘッダを含むフィールド */
  readonly #fields = new Map<number, readonly Bytes[]>();
  readonly #instances = new Map<string, Instance>();

  constructor(m: ModuleBuilder, find: FindClass) {
    this.#m = m;
    this.#find = find;
  }

  /** 形が同じ型は1つにまとめる */
  #struct(fields: readonly Bytes[], parent?: number): number {
    const key = `${parent}:${fields.join(";")}`;
    let type = this.#types.get(key);
    if (type === undefined) this.#types.set(key, (type = this.#m.typeGroup([structType(fields, parent)])));
    return type;
  }

  instance(file: ClassFile): Instance {
    if (file.superName === null) return { type: OBJECT, size: HEADER_SIZE, depth: 1 };
    const known = this.#instances.get(file.name);
    if (known) return known;
    const parent = this.instance(this.#find(file.superName));
    const own = ownFields(file).map((field) => storageOf(field.descriptor));
    let result = parent;
    if (own.length > 0) {
      if (parent.depth === MAX_DEPTH) throw new UnimplementedError(`クラス${file.name}の継承が深すぎる`);
      // 子の型は、親のフィールドもすべて書く
      const inherited = this.#fields.get(parent.type) ?? HEADER;
      const fields = [...inherited, ...own];
      const type = this.#struct(fields, parent.type);
      this.#fields.set(type, fields);
      result = { type, size: fields.length, depth: parent.depth + 1 };
    }
    this.#instances.set(file.name, result);
    return result;
  }

  /** インスタンスのフィールドの、型と番号 */
  instanceField(owner: ClassFile, field: Field): { type: number; index: number } {
    const { type, size } = this.instance(owner);
    const own = ownFields(owner);
    return { type, index: size - own.length + own.indexOf(field) };
  }

  /** staticフィールドを入れる構造体の型 */
  statics(file: ClassFile): number {
    return this.#struct(staticFields(file).map((field) => storageOf(field.descriptor)));
  }
}

/** JavaScriptから1つのインスタンスフィールドを読み書きするモジュール。getとsetをエクスポートする */
export function translateAccess(find: FindClass, target: MemberRef): Uint8Array<ArrayBuffer> {
  const found = findField(find, target);
  if (!found || isStatic(found.field)) throw new Error(`フィールド${target.className}.${target.name}がない`);
  const m = new ModuleBuilder();
  defineSharedTypes(m);
  const { type, index } = new Layouts(m, find).instanceField(found.owner, found.field);
  const value = wasmType[kindOf(target.descriptor)];
  const sign = signOf(target.descriptor);
  const get = sign === "S" ? op.structGetS : sign === "U" ? op.structGetU : op.structGet;
  const object = [...op.localGet(0), ...op.refCast(type)];
  m.exportFunc("get", m.define(m.func([nullableObject], [value]), [], [...object, ...get(type, index)]));
  m.exportFunc("set", m.define(m.func([nullableObject, value], []), [], [...object, ...op.localGet(1), ...op.structSet(type, index)]));
  return m.build();
}
