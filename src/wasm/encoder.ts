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
const vec = (items: readonly Bytes[]): number[] => uleb(items.length).concat(...(items as number[][]));

/** 値の型 */
export const t = {
  i32: [0x7f],
  i64: [0x7e],
  f32: [0x7d],
  f64: [0x7c],
  anyref: [0x6e],
  externref: [0x6f],
  funcref: [0x70],
  ref: (type: number): Bytes => [0x64, ...sleb(type)],
  refNull: (type: number): Bytes => [0x63, ...sleb(type)],
  /** 構造体と配列の要素だけに使える型 */
  i8: [0x78],
  i16: [0x77],
};

/** 命令 */
export const op = {
  unreachable: [0x00],
  /** block、loop、ifの始まり。endで閉じる */
  blockStart: [0x02, 0x40],
  loopStart: [0x03, 0x40],
  ifStart: (result?: Bytes): number[] => [0x04, ...(result ?? [0x40])],
  else: [0x05],
  end: [0x0b],
  br: (depth: number): number[] => [0x0c, ...uleb(depth)],
  brTable: (depths: readonly number[], otherwise: number): number[] => [
    0x0e, ...uleb(depths.length), ...depths.flatMap(uleb), ...uleb(otherwise),
  ],
  return: [0x0f],
  throw: (tag: number): number[] => [0x08, ...uleb(tag)],
  /** tagの例外を捕まえ、その中身を積んでlabelへ進む。labelは、このtry_tableの外側から数える */
  tryTable: (tag: number, label: number, result?: Bytes): number[] => [
    0x1f, ...(result ?? [0x40]), 1, 0x00, ...uleb(tag), ...uleb(label),
  ],
  /** 結果の型を持つblock */
  blockResult: (result: Bytes): number[] => [0x02, ...result],
  loop: (body: Bytes): number[] => [0x03, 0x40, ...body, 0x0b],
  brIf: (depth: number): number[] => [0x0d, ...uleb(depth)],
  /** 結果の型を持つif */
  ifElse: (result: Bytes, then: Bytes, otherwise: Bytes): number[] => [
    0x04, ...result, ...then, 0x05, ...otherwise, 0x0b,
  ],
  call: (func: number): number[] => [0x10, ...uleb(func)],
  callRef: (type: number): number[] => [0x14, ...uleb(type)],
  drop: [0x1a],
  select: [0x1b],
  localGet: (index: number): number[] => [0x20, ...uleb(index)],
  localSet: (index: number): number[] => [0x21, ...uleb(index)],
  localTee: (index: number): number[] => [0x22, ...uleb(index)],
  globalGet: (index: number): number[] => [0x23, ...uleb(index)],
  globalSet: (index: number): number[] => [0x24, ...uleb(index)],
  i32Const: (value: number): number[] => [0x41, ...sleb(value)],
  i64Const: (value: bigint): number[] => [0x42, ...sleb(value)],
  f32Const: (bits: number): number[] => [
    0x43, ...[0, 8, 16, 24].map((shift) => (bits >>> shift) & 0xff),
  ],
  f64Const: (bits: bigint): number[] => [
    0x44, ...[0n, 8n, 16n, 24n, 32n, 40n, 48n, 56n].map((shift) => Number((bits >> shift) & 0xffn)),
  ],
  i32Eqz: [0x45],
  i32Eq: [0x46],
  i32Ne: [0x47],
  i32LtS: [0x48],
  i32GtS: [0x4a],
  i32LeS: [0x4c],
  i32GeS: [0x4e],
  i64Eqz: [0x50],
  i64Eq: [0x51],
  i64Ne: [0x52],
  i64LtS: [0x53],
  i64GtS: [0x55],
  f32Lt: [0x5d],
  f32Gt: [0x5e],
  f32Le: [0x5f],
  f32Ge: [0x60],
  f64Lt: [0x63],
  f64Gt: [0x64],
  f64Le: [0x65],
  f64Ge: [0x66],
  i32Add: [0x6a],
  i32Sub: [0x6b],
  i32Mul: [0x6c],
  i32DivS: [0x6d],
  i32RemS: [0x6f],
  i32And: [0x71],
  i32Or: [0x72],
  i32Xor: [0x73],
  i32Shl: [0x74],
  i32ShrS: [0x75],
  i32ShrU: [0x76],
  i64Add: [0x7c],
  i64Sub: [0x7d],
  i64Mul: [0x7e],
  i64DivS: [0x7f],
  i64RemS: [0x81],
  i64And: [0x83],
  i64Or: [0x84],
  i64Xor: [0x85],
  i64Shl: [0x86],
  i64ShrS: [0x87],
  i64ShrU: [0x88],
  f32Neg: [0x8c],
  f32Add: [0x92],
  f32Sub: [0x93],
  f32Mul: [0x94],
  f32Div: [0x95],
  f64Neg: [0x9a],
  f64Add: [0xa0],
  f64Sub: [0xa1],
  f64Mul: [0xa2],
  f64Div: [0xa3],
  i32WrapI64: [0xa7],
  i64ExtendI32S: [0xac],
  i64ExtendI32U: [0xad],
  f32ConvertI32S: [0xb2],
  f32ConvertI64S: [0xb4],
  f32DemoteF64: [0xb6],
  f64ConvertI32S: [0xb7],
  f64ConvertI64S: [0xb9],
  f64PromoteF32: [0xbb],
  i32ReinterpretF32: [0xbc],
  i64ReinterpretF64: [0xbd],
  f32ReinterpretI32: [0xbe],
  f64ReinterpretI64: [0xbf],
  i32Extend8S: [0xc0],
  i32Extend16S: [0xc1],
  /** NaNは0になり、範囲外は最大値か最小値になる変換 */
  i32TruncSatF32S: [0xfc, 0],
  i32TruncSatF64S: [0xfc, 2],
  i64TruncSatF32S: [0xfc, 4],
  i64TruncSatF64S: [0xfc, 6],
  refNullAny: [0xd0, 0x6e],
  refNullFunc: [0xd0, 0x70],
  refIsNull: [0xd1],
  refNull: (type: number): number[] => [0xd0, ...sleb(type)],
  structNew: (type: number): number[] => [0xfb, 0, ...uleb(type)],
  structGet: (type: number, field: number): number[] => [0xfb, 2, ...uleb(type), ...uleb(field)],
  structNewDefault: (type: number): number[] => [0xfb, 1, ...uleb(type)],
  structGetS: (type: number, field: number): number[] => [0xfb, 3, ...uleb(type), ...uleb(field)],
  structGetU: (type: number, field: number): number[] => [0xfb, 4, ...uleb(type), ...uleb(field)],
  arrayNewDefault: (type: number): number[] => [0xfb, 7, ...uleb(type)],
  arrayGet: (type: number): number[] => [0xfb, 11, ...uleb(type)],
  arrayGetS: (type: number): number[] => [0xfb, 12, ...uleb(type)],
  arrayGetU: (type: number): number[] => [0xfb, 13, ...uleb(type)],
  arraySet: (type: number): number[] => [0xfb, 14, ...uleb(type)],
  arrayLen: [0xfb, 15],
  arrayCopy: (to: number, from: number): number[] => [0xfb, 17, ...uleb(to), ...uleb(from)],
  refEq: [0xd3],
  i32GeU: [0x4f],
  structSet: (type: number, field: number): number[] => [0xfb, 5, ...uleb(type), ...uleb(field)],
  refTest: (type: number): number[] => [0xfb, 20, ...sleb(type)],
  refCast: (type: number): number[] => [0xfb, 22, ...sleb(type)],
} as const;

const field = (type: Bytes): Bytes => [...type, 1];
/** typeGroupに渡す型。中身はどれも変更できる */
export const structType = (fields: readonly Bytes[], parent?: number): Bytes => [
  0x50, ...vec(parent === undefined ? [] : [uleb(parent)]), 0x5f, ...vec(fields.map(field)),
];
export const arrayType = (element: Bytes): Bytes => [0x50, 0, 0x5e, ...field(element)];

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
  #importedFunctions = 0;
  #importedGlobals = 0;
  #functions: number[][] = [];
  #globals: number[][] = [];
  #exports: number[][] = [];
  #bodies: number[][] = [];
  #tags: number[][] = [];
  #importedTags = 0;
  /** 関数ごとの、大きさと変数の宣言が占めるバイト数 */
  #headers: number[] = [];
  /** スタックトレースに出る、モジュールの名前 */
  name = "";

  /** 次に定義する型の番号。再帰グループの中で自分や仲間を指すのに使う */
  get nextType(): number {
    return this.#typeCount;
  }

  func(params: readonly Bytes[], results: readonly Bytes[]): number {
    this.#types.push([0x60, ...vec(params), ...vec(results)]);
    return this.#typeCount++;
  }

  /** 書き出し済みの型の並びを、1つの再帰グループとして定義する。先頭の型の番号を返す */
  typeGroup(types: readonly Bytes[]): number {
    const first = this.#typeCount;
    this.#types.push([0x4e, ...vec(types)]);
    this.#typeCount += types.length;
    return first;
  }

  /** 構造体の再帰グループを定義し、先頭の型の番号を返す。どの型も継承できる */
  structGroup(structs: readonly StructType[]): number {
    return this.typeGroup(structs.map(({ fields, parent }) => structType(fields, parent)));
  }

  importFunc(module: string, field: string, type: number): number {
    if (this.#functions.length > 0) throw new Error("関数のインポートは、関数の定義より前に置く");
    this.#imports.push([...name(module), ...name(field), 0x00, ...uleb(type)]);
    return this.#importedFunctions++;
  }

  /** 変更できるグローバル変数をインポートする */
  importGlobal(module: string, field: string, type: Bytes): number {
    if (this.#globals.length > 0) throw new Error("グローバル変数のインポートは、定義より前に置く");
    this.#imports.push([...name(module), ...name(field), 0x03, ...type, 1]);
    return this.#importedGlobals++;
  }

  /** 例外の種類をインポートする。typeは、中身を引数とする関数の型 */
  importTag(module: string, field: string, type: number): number {
    if (this.#tags.length > 0) throw new Error("例外の種類のインポートは、定義より前に置く");
    this.#imports.push([...name(module), ...name(field), 0x04, 0x00, ...uleb(type)]);
    return this.#importedTags++;
  }

  tag(type: number): number {
    return this.#importedTags + this.#tags.push([0x00, ...uleb(type)]) - 1;
  }

  exportTag(field: string, index: number): void {
    this.#exports.push([...name(field), 0x04, ...uleb(index)]);
  }

  define(type: number, locals: readonly Bytes[], body: Bytes): number {
    this.#functions.push(uleb(type));
    const declared = vec(locals.map((local) => [1, ...local]));
    const code = declared.concat(body, 0x0b);
    const size = uleb(code.length);
    this.#headers.push(size.length + declared.length);
    this.#bodies.push(size.concat(code));
    return this.#importedFunctions + this.#functions.length - 1;
  }

  global(type: Bytes, init: Bytes): number {
    this.#globals.push([...type, 1, ...init, 0x0b]);
    return this.#importedGlobals + this.#globals.length - 1;
  }

  exportFunc(field: string, index: number): void {
    this.#exports.push([...name(field), 0x00, ...uleb(index)]);
  }

  build(): Uint8Array<ArrayBuffer> {
    return this.buildWithOffsets().bytes;
  }

  /** codeStartsは、定義した関数ごとの、最初の命令の位置 */
  buildWithOffsets(): { bytes: Uint8Array<ArrayBuffer>; codeStarts: number[] } {
    const sections: [number, number[][]][] = [
      [1, this.#types],
      [2, this.#imports],
      [3, this.#functions],
      [13, this.#tags],
      [6, this.#globals],
      [7, this.#exports],
      [10, this.#bodies],
    ];
    const codeStarts: number[] = [];
    const out = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
    for (const [id, items] of sections) {
      if (items.length === 0) continue;
      const content = vec(items);
      out.push(id, ...uleb(content.length));
      if (id === 10) {
        let at = out.length + uleb(items.length).length;
        items.forEach((item, i) => {
          codeStarts.push(at + this.#headers[i]!);
          at += item.length;
        });
      }
      for (const byte of content) out.push(byte);
    }
    if (this.name) {
      const moduleName = name(this.name);
      const content = [...name("name"), 0, ...uleb(moduleName.length), ...moduleName];
      out.push(0, ...uleb(content.length), ...content);
    }
    return { bytes: Uint8Array.from(out), codeStarts };
  }
}
