// フィールドの配置。クラスの親の鎖だけから決まるので、どのモジュールで計算しても同じになる。

import { ACC_STATIC, type ClassFile, type Field, type MemberRef } from "../classfile/parser.ts";
import { structType, type Bytes, type ModuleBuilder } from "../wasm/encoder.ts";
import { HEADER, HEADER_SIZE, OBJECT, storageOf } from "./types.ts";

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

/** モジュールの中で使う、クラスごとの構造体の型 */
export class Layouts {
  readonly #m: ModuleBuilder;
  readonly #find: FindClass;
  readonly #types = new Map<string, number>();
  /** インスタンスの型ごとの、ヘッダを含むフィールド */
  readonly #fields = new Map<number, readonly Bytes[]>();
  readonly #instances = new Map<string, { type: number; size: number }>();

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

  /** インスタンスの型と、ヘッダを含むフィールドの数 */
  instance(file: ClassFile): { type: number; size: number } {
    if (file.superName === null) return { type: OBJECT, size: HEADER_SIZE };
    const known = this.#instances.get(file.name);
    if (known) return known;
    const parent = this.instance(this.#find(file.superName));
    const own = ownFields(file).map((field) => storageOf(field.descriptor));
    let result = parent;
    if (own.length > 0) {
      // 子の型は、親のフィールドもすべて書く
      const inherited = this.#fields.get(parent.type) ?? HEADER;
      const fields = [...inherited, ...own];
      const type = this.#struct(fields, parent.type);
      this.#fields.set(type, fields);
      result = { type, size: fields.length };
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
