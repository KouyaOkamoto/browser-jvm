// WasmGCのモジュールをバイト列に書き出す小さなエンコーダ。
// ブラウザとNodeの両方で使うため、どちらにも固有のAPIは使わない。

export type Bytes = readonly number[];

/** 符号なしLEB128 */
export function uleb(value: number): number[] {
  const out: number[] = [];
  do {
    const byte = value % 128;
    value = Math.floor(value / 128);
    out.push(value > 0 ? byte | 0x80 : byte);
  } while (value > 0);
  return out;
}

/** 符号つきLEB128 */
export function sleb(value: number | bigint): number[] {
  let rest = BigInt(value);
  const out: number[] = [];
  for (;;) {
    const byte = Number(rest & 0x7fn);
    rest >>= 7n;
    if ((rest === 0n && byte < 0x40) || (rest === -1n && byte >= 0x40)) return [...out, byte];
    out.push(byte | 0x80);
  }
}

const name = (text: string): number[] => {
  const bytes = new TextEncoder().encode(text);
  return [...uleb(bytes.length), ...bytes];
};
const vec = (items: readonly Bytes[]): number[] => [...uleb(items.length), ...items.flat()];

/** 値の型 */
export const t = {
  i32: [0x7f],
  i64: [0x7e],
  anyref: [0x6e],
  externref: [0x6f],
  funcref: [0x70],
  ref: (type: number): Bytes => [0x64, ...sleb(type)],
  refNull: (type: number): Bytes => [0x63, ...sleb(type)],
};

/** 命令 */
export const op = {
  loop: (body: Bytes): number[] => [0x03, 0x40, ...body, 0x0b],
  brIf: (depth: number): number[] => [0x0d, ...uleb(depth)],
  /** 結果の型を持つif */
  ifElse: (result: Bytes, then: Bytes, otherwise: Bytes): number[] => [
    0x04, ...result, ...then, 0x05, ...otherwise, 0x0b,
  ],
  call: (func: number): number[] => [0x10, ...uleb(func)],
  callRef: (type: number): number[] => [0x14, ...uleb(type)],
  drop: [0x1a],
  localGet: (index: number): number[] => [0x20, ...uleb(index)],
  localSet: (index: number): number[] => [0x21, ...uleb(index)],
  localTee: (index: number): number[] => [0x22, ...uleb(index)],
  globalGet: (index: number): number[] => [0x23, ...uleb(index)],
  globalSet: (index: number): number[] => [0x24, ...uleb(index)],
  i32Const: (value: number): number[] => [0x41, ...sleb(value)],
  i64Const: (value: bigint): number[] => [0x42, ...sleb(value)],
  i32Eqz: [0x45],
  i32Sub: [0x6b],
  i64Ne: [0x52],
  i64Add: [0x7c],
  i64Sub: [0x7d],
  i64Mul: [0x7e],
  i64Xor: [0x85],
  refNull: (type: number): number[] => [0xd0, ...sleb(type)],
  structNew: (type: number): number[] => [0xfb, 0, ...uleb(type)],
  structGet: (type: number, field: number): number[] => [0xfb, 2, ...uleb(type), ...uleb(field)],
  structSet: (type: number, field: number): number[] => [0xfb, 5, ...uleb(type), ...uleb(field)],
  refTest: (type: number): number[] => [0xfb, 20, ...sleb(type)],
  refCast: (type: number): number[] => [0xfb, 22, ...sleb(type)],
} as const;

export interface StructType {
  /** 変更できるフィールドの型 */
  fields: readonly Bytes[];
  /** 親の型の番号 */
  parent?: number;
}

export class ModuleBuilder {
  #types: number[][] = [];
  #typeCount = 0;
  #imports: number[][] = [];
  #functions: number[][] = [];
  #globals: number[][] = [];
  #exports: number[][] = [];
  #bodies: number[][] = [];

  /** 次に定義する型の番号。再帰グループの中で自分や仲間を指すのに使う */
  get nextType(): number {
    return this.#typeCount;
  }

  func(params: readonly Bytes[], results: readonly Bytes[]): number {
    this.#types.push([0x60, ...vec(params), ...vec(results)]);
    return this.#typeCount++;
  }

  /** 構造体の再帰グループを定義し、先頭の型の番号を返す。どの型も継承できる */
  structGroup(structs: readonly StructType[]): number {
    const first = this.#typeCount;
    this.#types.push([
      0x4e,
      ...vec(
        structs.map(({ fields, parent }) => [
          0x50,
          ...vec(parent === undefined ? [] : [uleb(parent)]),
          0x5f,
          ...vec(fields.map((field) => [...field, 1])),
        ]),
      ),
    ]);
    this.#typeCount += structs.length;
    return first;
  }

  importFunc(module: string, field: string, type: number): number {
    if (this.#functions.length > 0) throw new Error("関数のインポートは、関数の定義より前に置く");
    this.#imports.push([...name(module), ...name(field), 0x00, ...uleb(type)]);
    return this.#imports.length - 1;
  }

  define(type: number, locals: readonly Bytes[], body: Bytes): number {
    this.#functions.push(uleb(type));
    const code = [...vec(locals.map((local) => [1, ...local])), ...body, 0x0b];
    this.#bodies.push([...uleb(code.length), ...code]);
    return this.#imports.length + this.#functions.length - 1;
  }

  global(type: Bytes, init: Bytes): number {
    this.#globals.push([...type, 1, ...init, 0x0b]);
    return this.#globals.length - 1;
  }

  exportFunc(field: string, index: number): void {
    this.#exports.push([...name(field), 0x00, ...uleb(index)]);
  }

  build(): Uint8Array<ArrayBuffer> {
    const sections: [number, number[][]][] = [
      [1, this.#types],
      [2, this.#imports],
      [3, this.#functions],
      [6, this.#globals],
      [7, this.#exports],
      [10, this.#bodies],
    ];
    const out = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
    for (const [id, items] of sections) {
      if (items.length === 0) continue;
      const content = vec(items);
      out.push(id, ...uleb(content.length));
      for (const byte of content) out.push(byte);
    }
    return Uint8Array.from(out);
  }
}
