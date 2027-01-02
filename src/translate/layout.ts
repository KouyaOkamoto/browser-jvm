// フィールドの配置。クラスの親の鎖だけから決まるので、どのモジュールで計算しても同じになる。

import { ACC_STATIC, type ClassFile, type Field, type MemberRef } from "../classfile/parser.ts";
import { ModuleBuilder, op, structType, t, type Bytes } from "../wasm/encoder.ts";
import { UnimplementedError } from "./method.ts";
import {
  defineSharedTypes,
  HEADER,
  HEADER_CLASS,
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

/**
 * JavaScriptから1つのフィールドを読み書きするモジュール。getとsetをエクスポートする。
 * 最初の引数は、インスタンスフィールドならオブジェクト、staticフィールドなら入れ物
 */
export function translateAccess(find: FindClass, owner: ClassFile, field: Field): Uint8Array<ArrayBuffer> {
  const m = new ModuleBuilder();
  defineSharedTypes(m);
  const layouts = new Layouts(m, find);
  const { type, index } = isStatic(field)
    ? { type: layouts.statics(owner), index: staticFields(owner).indexOf(field) }
    : layouts.instanceField(owner, field);
  const holder = isStatic(field) ? t.anyref : nullableObject;
  const value = wasmType[kindOf(field.descriptor)];
  const sign = signOf(field.descriptor);
  const get = sign === "S" ? op.structGetS : sign === "U" ? op.structGetU : op.structGet;
  const object = [...op.localGet(0), ...op.refCast(type)];
  m.exportFunc("get", m.define(m.func([holder], [value]), [], [...object, ...get(type, index)]));
  m.exportFunc("set", m.define(m.func([holder, value], []), [], [...object, ...op.localGet(1), ...op.structSet(type, index)]));
  return m.build();
}

/** 配列ではないオブジェクトを写す関数cloneをエクスポートする。ハッシュ値とロックは引き継がない */
export function translateClone(find: FindClass, file: ClassFile): Uint8Array<ArrayBuffer> {
  const m = new ModuleBuilder();
  defineSharedTypes(m);
  const layouts = new Layouts(m, find);
  const { type } = layouts.instance(file);
  const chain: ClassFile[] = [];
  for (let each = file; each.superName !== null; each = find(each.superName)) chain.unshift(each);
  const body = [
    ...op.localGet(0), ...op.structGet(OBJECT, HEADER_CLASS), ...op.i32Const(0), ...op.refNullAny,
    ...chain.flatMap((owner) => ownFields(owner).flatMap((field) => {
      const at = layouts.instanceField(owner, field);
      const get = signOf(field.descriptor) ? op.structGetS : op.structGet;
      return [...op.localGet(0), ...op.refCast(at.type), ...get(at.type, at.index)];
    })),
    ...op.structNew(type),
  ];
  m.exportFunc("clone", m.define(m.func([nullableObject], [nullableObject]), [], body));
  return m.build();
}
