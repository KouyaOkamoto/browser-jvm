// classファイルを解析する (JVM仕様 第4章)。

export class ClassFormatError extends Error {}

export type Constant =
  | { tag: "utf8"; value: string }
  | { tag: "int"; value: number }
  /** NaNのビットを失わないように、ビット列で持つ */
  | { tag: "float"; bits: number }
  | { tag: "long"; value: bigint }
  | { tag: "double"; bits: bigint }
  | { tag: "class" | "string" | "methodType" | "module" | "package"; index: number }
  | { tag: "field" | "method" | "interfaceMethod"; classIndex: number; nameAndTypeIndex: number }
  | { tag: "nameAndType"; nameIndex: number; descriptorIndex: number }
  | { tag: "methodHandle"; kind: number; index: number }
  | DynamicConstant
  | (Omit<DynamicConstant, "tag"> & { tag: "invokeDynamic" });

/** 初めて使うときに、ブートストラップメソッドが作る定数 */
export interface DynamicConstant {
  tag: "dynamic";
  bootstrapIndex: number;
  nameAndTypeIndex: number;
}

export interface MemberRef {
  className: string;
  name: string;
  descriptor: string;
  /** メソッドの場合、インターフェースのメソッドか */
  isInterface: boolean;
}

export type VerificationType =
  | { kind: "top" | "int" | "float" | "double" | "long" | "null" | "uninitializedThis" }
  | { kind: "object"; className: string }
  | { kind: "uninitialized"; newOffset: number };

/** 分岐先での型。longとdoubleも1要素で表す */
export interface Frame {
  offset: number;
  locals: VerificationType[];
  stack: VerificationType[];
}

export interface Handler {
  start: number;
  end: number;
  handler: number;
  catchType: string | null;
}

export interface Code {
  maxStack: number;
  maxLocals: number;
  bytes: Uint8Array;
  handlers: Handler[];
  frames: Frame[];
  /** 命令の位置から行番号への対応。書かれていなければ空 */
  lines: { start: number; line: number }[];
  /** デバッグ情報にある変数の名前。書かれていなければ空 */
  variables: { start: number; end: number; name: string; slot: number }[];
}

export interface Member {
  flags: number;
  name: string;
  descriptor: string;
}

export interface Field extends Member {
  /** ConstantValue属性の、定数プールでの番号 */
  constantIndex?: number;
  /** 総称型のシグネチャ */
  signature?: string;
  /** RuntimeVisibleAnnotations属性と、RuntimeVisibleTypeAnnotations属性の中身 */
  annotations?: Uint8Array;
  typeAnnotations?: Uint8Array;
}

export interface Method extends Member {
  code?: Code;
  /** throwsに書いたクラス */
  exceptions: string[];
  /** 総称型のシグネチャ */
  signature?: string;
  /** RuntimeVisibleAnnotations属性の中身と、そこにある注釈の型 ("Ljava/lang/Deprecated;" の形) */
  annotations?: Uint8Array;
  annotationTypes: string[];
  /** RuntimeVisibleParameterAnnotations属性と、AnnotationDefault属性の中身 */
  parameterAnnotations?: Uint8Array;
  annotationDefault?: Uint8Array;
  typeAnnotations?: Uint8Array;
  /** MethodParameters属性。名前のない引数はundefined */
  parameters?: { name?: string; flags: number }[];
}

/** recordの要素 */
export interface RecordComponent {
  name: string;
  descriptor: string;
  signature?: string;
  annotations?: Uint8Array;
  typeAnnotations?: Uint8Array;
}

/** invokedynamicの結び付け方。どちらも定数プールの番号 */
export interface BootstrapMethod {
  handleIndex: number;
  argumentIndexes: number[];
}

/** InnerClasses属性の1行。自分自身のほか、使っているクラスも載る */
export interface InnerClass {
  className: string;
  /** メンバーとして宣言したクラス。ローカルクラスと匿名クラスならnull */
  outer: string | null;
  /** ソースコードでの名前。匿名クラスならnull */
  simpleName: string | null;
  /** ソースコードどおりのフラグ */
  flags: number;
}

export interface ClassFile {
  major: number;
  minor: number;
  flags: number;
  name: string;
  superName: string | null;
  interfaces: string[];
  fields: Field[];
  methods: Method[];
  constants: ConstantPool;
  /** SourceFile属性の、ソースファイルの名前 */
  sourceFile?: string;
  /** Record属性があるか */
  /** Record属性がなければundefined */
  recordComponents?: RecordComponent[];
  innerClasses: InnerClass[];
  /** メソッドの中などで宣言したクラスなら、それを囲むクラスとメソッド */
  enclosingMethod?: { className: string; method?: { name: string; descriptor: string } };
  /** 総称型のシグネチャ */
  signature?: string;
  /** RuntimeVisibleAnnotations属性の中身 */
  annotations?: Uint8Array;
  typeAnnotations?: Uint8Array;
  bootstrapMethods: BootstrapMethod[];
  /** 自分がネストの親なら省かれる */
  nestHost?: string;
  nestMembers: string[];
  /** sealedでなければ省かれる */
  permittedSubclasses?: string[];
  /** 名前で探せない隠しクラスか。nameはJVMの中だけで使う "元の名前.番号" になる */
  isHidden: boolean;
}

export const ACC_PUBLIC = 0x0001;
export const ACC_PRIVATE = 0x0002;
export const ACC_PROTECTED = 0x0004;
export const ACC_STATIC = 0x0008;
export const ACC_FINAL = 0x0010;
/** classファイルのフラグだけにある印。リフレクションでは見えない */
export const ACC_SUPER = 0x0020;
export const ACC_SYNCHRONIZED = 0x0020;
export const ACC_VARARGS = 0x0080;
export const ACC_NATIVE = 0x0100;
export const ACC_INTERFACE = 0x0200;
export const ACC_ABSTRACT = 0x0400;

const MAX_MAJOR = 69;

class Reader {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  at = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u1(): number {
    return this.view.getUint8(this.at++);
  }
  u2(): number {
    this.at += 2;
    return this.view.getUint16(this.at - 2);
  }
  u4(): number {
    this.at += 4;
    return this.view.getUint32(this.at - 4);
  }
  slice(length: number): Uint8Array {
    if (this.at + length > this.bytes.length) throw new ClassFormatError("ファイルが途中で終わっている");
    this.at += length;
    return this.bytes.subarray(this.at - length, this.at);
  }
  list<T>(count: number, read: () => T): T[] {
    return Array.from({ length: count }, read);
  }
}

/** 変形UTF-8。U+0000は2バイト、BMPの外の文字はサロゲートごとに3バイトで書かれる */
function decodeUtf8(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  /** 2バイト目より後のバイトの、下位6ビット */
  const rest = () => {
    const byte = bytes[i++];
    if (byte === undefined || byte >> 6 !== 0b10) throw new ClassFormatError("変形UTF-8の文字が途中で終わっている");
    return byte & 0x3f;
  };
  while (i < bytes.length) {
    const a = bytes[i++]!;
    if (a > 0 && a < 0x80) out += String.fromCharCode(a);
    else if (a >> 5 === 0b110) out += String.fromCharCode(((a & 0x1f) << 6) | rest());
    else if (a >> 4 === 0b1110) {
      out += String.fromCharCode(((a & 0x0f) << 12) | (rest() << 6) | rest());
    } else throw new ClassFormatError(`変形UTF-8として正しくないバイト: ${a}`);
  }
  return out;
}

export class ConstantPool {
  readonly #entries: (Constant | undefined)[];

  constructor(entries: (Constant | undefined)[]) {
    this.#entries = entries;
  }

  get(index: number): Constant {
    const entry = this.#entries[index];
    if (!entry) throw new ClassFormatError(`定数プールの${index}番がない`);
    return entry;
  }

  #expect<T extends Constant["tag"]>(index: number, ...tags: T[]): Constant & { tag: T } {
    const entry = this.get(index);
    if (!(tags as string[]).includes(entry.tag)) {
      throw new ClassFormatError(`定数プールの${index}番が${tags.join("か")}ではなく${entry.tag}`);
    }
    return entry as Constant & { tag: T };
  }

  utf8(index: number): string {
    return this.#expect(index, "utf8").value;
  }

  /** クラスの定数1つだけの名前を変える。同じ文字列を使うほかの定数には影響しない */
  renameClass(index: number, name: string): void {
    this.#expect(index, "class");
    this.#entries[index] = { tag: "class", index: this.#entries.push({ tag: "utf8", value: name }) - 1 };
  }

  className(index: number): string {
    return this.utf8(this.#expect(index, "class").index);
  }

  nameAndType(index: number): { name: string; descriptor: string } {
    const { nameIndex, descriptorIndex } = this.#expect(index, "nameAndType");
    return { name: this.utf8(nameIndex), descriptor: this.utf8(descriptorIndex) };
  }

  member(index: number): MemberRef {
    const entry = this.#expect(index, "field", "method", "interfaceMethod");
    return {
      className: this.className(entry.classIndex),
      ...this.nameAndType(entry.nameAndTypeIndex),
      isInterface: entry.tag === "interfaceMethod",
    };
  }
}

function readConstants(r: Reader): ConstantPool {
  const count = r.u2();
  const entries: (Constant | undefined)[] = [undefined];
  while (entries.length < count) {
    const tag = r.u1();
    switch (tag) {
      case 1: entries.push({ tag: "utf8", value: decodeUtf8(r.slice(r.u2())) }); break;
      case 3: entries.push({ tag: "int", value: r.u4() | 0 }); break;
      case 4: entries.push({ tag: "float", bits: r.u4() }); break;
      // longとdoubleは番号を2つ使う
      case 5: entries.push({ tag: "long", value: BigInt.asIntN(64, readU8(r)) }, undefined); break;
      case 6: entries.push({ tag: "double", bits: readU8(r) }, undefined); break;
      case 7: entries.push({ tag: "class", index: r.u2() }); break;
      case 8: entries.push({ tag: "string", index: r.u2() }); break;
      case 9: entries.push({ tag: "field", classIndex: r.u2(), nameAndTypeIndex: r.u2() }); break;
      case 10: entries.push({ tag: "method", classIndex: r.u2(), nameAndTypeIndex: r.u2() }); break;
      case 11: entries.push({ tag: "interfaceMethod", classIndex: r.u2(), nameAndTypeIndex: r.u2() }); break;
      case 12: entries.push({ tag: "nameAndType", nameIndex: r.u2(), descriptorIndex: r.u2() }); break;
      case 15: entries.push({ tag: "methodHandle", kind: r.u1(), index: r.u2() }); break;
      case 16: entries.push({ tag: "methodType", index: r.u2() }); break;
      case 17: entries.push({ tag: "dynamic", bootstrapIndex: r.u2(), nameAndTypeIndex: r.u2() }); break;
      case 18: entries.push({ tag: "invokeDynamic", bootstrapIndex: r.u2(), nameAndTypeIndex: r.u2() }); break;
      case 19: entries.push({ tag: "module", index: r.u2() }); break;
      case 20: entries.push({ tag: "package", index: r.u2() }); break;
      default: throw new ClassFormatError(`定数プールの種類が正しくない: ${tag}`);
    }
  }
  return new ConstantPool(entries);
}

const readU8 = (r: Reader): bigint => (BigInt(r.u4()) << 32n) | BigInt(r.u4());

function readRecordComponent(r: Reader, constants: ConstantPool): RecordComponent {
  const component: RecordComponent = { name: constants.utf8(r.u2()), descriptor: constants.utf8(r.u2()) };
  readAttributes(r, constants, (attribute, length) => {
    if (attribute === "Signature") component.signature = constants.utf8(r.u2());
    else if (attribute === "RuntimeVisibleAnnotations") component.annotations = r.slice(length);
    else if (attribute === "RuntimeVisibleTypeAnnotations") component.typeAnnotations = r.slice(length);
  });
  return component;
}

/** 属性を順に渡す。読まなかった中身は飛ばす */
function readAttributes(r: Reader, constants: ConstantPool, visit: (name: string, length: number) => void): void {
  for (let n = r.u2(); n > 0; n--) {
    const name = constants.utf8(r.u2());
    const length = r.u4();
    const end = r.at + length;
    if (end > r.bytes.length) throw new ClassFormatError(`属性${name}が途中で終わっている`);
    visit(name, length);
    r.at = end;
  }
}

const SIMPLE_TYPES = ["top", "int", "float", "double", "long", "null", "uninitializedThis"] as const;

function readVerificationType(r: Reader, constants: ConstantPool): VerificationType {
  const tag = r.u1();
  const simple = SIMPLE_TYPES[tag];
  if (simple) return { kind: simple };
  if (tag === 7) return { kind: "object", className: constants.className(r.u2()) };
  if (tag === 8) return { kind: "uninitialized", newOffset: r.u2() };
  throw new ClassFormatError(`検証用の型の種類が正しくない: ${tag}`);
}

/** 引数だけで決まる、メソッドの入口でのローカル変数の型 */
function initialLocals(owner: string, method: Member): VerificationType[] {
  const locals: VerificationType[] = parseDescriptor(method.descriptor).params.map(verificationType);
  if (method.flags & ACC_STATIC) return locals;
  return [method.name === "<init>" ? { kind: "uninitializedThis" } : { kind: "object", className: owner }, ...locals];
}

/** 差分で書かれたStackMapTableを、各分岐先での完全な型に展開する */
function readFrames(r: Reader, constants: ConstantPool, initial: VerificationType[]): Frame[] {
  const type = () => readVerificationType(r, constants);
  let locals = initial;
  let offset = -1;
  return r.list(r.u2(), () => {
    const kind = r.u1();
    let stack: VerificationType[] = [];
    let delta: number;
    if (kind < 64) delta = kind;
    else if (kind < 128) {
      delta = kind - 64;
      stack = [type()];
    } else if (kind < 247) throw new ClassFormatError(`StackMapTableの種類が正しくない: ${kind}`);
    else {
      delta = r.u2();
      if (kind === 247) stack = [type()];
      else if (kind < 251) locals = locals.slice(0, locals.length - (251 - kind));
      else if (kind < 255 && kind > 251) locals = [...locals, ...r.list(kind - 251, type)];
      else if (kind === 255) {
        locals = r.list(r.u2(), type);
        stack = r.list(r.u2(), type);
      }
    }
    offset += delta + 1;
    return { offset, locals, stack };
  });
}

function readCode(r: Reader, constants: ConstantPool, initial: VerificationType[]): Code {
  const maxStack = r.u2();
  const maxLocals = r.u2();
  const bytes = r.slice(r.u4());
  const handlers = r.list(r.u2(), () => {
    const [start, end, handler, type] = [r.u2(), r.u2(), r.u2(), r.u2()];
    return { start, end, handler, catchType: type === 0 ? null : constants.className(type) };
  });
  let frames: Frame[] = [];
  const lines: Code["lines"] = [];
  const variables: Code["variables"] = [];
  readAttributes(r, constants, (name) => {
    if (name === "StackMapTable") frames = readFrames(r, constants, initial);
    else if (name === "LineNumberTable") lines.push(...r.list(r.u2(), () => ({ start: r.u2(), line: r.u2() })));
    else if (name === "LocalVariableTable") {
      variables.push(
        ...r.list(r.u2(), () => {
          const [start, length, nameIndex, , slot] = [r.u2(), r.u2(), r.u2(), r.u2(), r.u2()];
          return { start, end: start + length, name: constants.utf8(nameIndex), slot };
        }),
      );
    }
  });
  return { maxStack, maxLocals, bytes, handlers, frames, lines, variables };
}

/** 注釈を読み、型の名前を返す。値は読み飛ばす */
function readAnnotation(r: Reader, constants: ConstantPool): string {
  const type = constants.utf8(r.u2());
  const skipValue = (): void => {
    const tag = String.fromCharCode(r.u1());
    if (tag === "e") r.slice(4);
    else if (tag === "@") readAnnotation(r, constants);
    else if (tag === "[") r.list(r.u2(), skipValue);
    else r.slice(2);
  };
  r.list(r.u2(), () => {
    r.slice(2);
    skipValue();
  });
  return type;
}

/** hiddenSuffixを渡すと、隠しクラスとして読み、名前の後に付ける */
export function parseClass(bytes: Uint8Array, hiddenSuffix?: string): ClassFile {
  try {
    return readClass(new Reader(bytes), hiddenSuffix);
  } catch (error) {
    // DataViewの範囲外の読み取り
    if (error instanceof RangeError) throw new ClassFormatError("ファイルが途中で終わっている", { cause: error });
    throw error;
  }
}

function readClass(r: Reader, hiddenSuffix?: string): ClassFile {
  if (r.u4() !== 0xcafebabe) throw new ClassFormatError("classファイルではない");
  const minor = r.u2();
  const major = r.u2();
  if (major >= 56 && minor === 0xffff) throw new ClassFormatError("プレビュー機能を使うclassファイルには対応しない");
  // 版56からは、プレビュー機能を使わなければマイナー番号は必ず0
  if (major < 45 || major > MAX_MAJOR || (major >= 56 && minor !== 0)) {
    throw new ClassFormatError(`対応しないclassファイルの版: ${major}.${minor}`);
  }
  const constants = readConstants(r);
  const flags = r.u2();
  const nameIndex = r.u2();
  // 自分を指す定数だけが隠しクラスを指す。型の記述子にある同じ名前は、別のクラスを指す
  if (hiddenSuffix !== undefined) constants.renameClass(nameIndex, constants.className(nameIndex) + hiddenSuffix);
  const name = constants.className(nameIndex);
  const superIndex = r.u2();
  const interfaces = r.list(r.u2(), () => constants.className(r.u2()));
  const member = (): Member => ({ flags: r.u2(), name: constants.utf8(r.u2()), descriptor: constants.utf8(r.u2()) });
  const fields = r.list(r.u2(), () => {
    const field: Field = member();
    readAttributes(r, constants, (attribute, length) => {
      if (attribute === "ConstantValue") field.constantIndex = r.u2();
      else if (attribute === "Signature") field.signature = constants.utf8(r.u2());
      else if (attribute === "RuntimeVisibleAnnotations") field.annotations = r.slice(length);
      else if (attribute === "RuntimeVisibleTypeAnnotations") field.typeAnnotations = r.slice(length);
    });
    return field;
  });
  const methods = r.list(r.u2(), () => {
    const method: Method = { ...member(), exceptions: [], annotationTypes: [] };
    readAttributes(r, constants, (attribute, length) => {
      if (attribute === "Code") method.code = readCode(r, constants, initialLocals(name, method));
      else if (attribute === "Exceptions") method.exceptions = r.list(r.u2(), () => constants.className(r.u2()));
      else if (attribute === "Signature") method.signature = constants.utf8(r.u2());
      else if (attribute === "RuntimeVisibleAnnotations") {
        method.annotations = r.slice(length);
        const annotations = new Reader(method.annotations);
        method.annotationTypes = annotations.list(annotations.u2(), () => readAnnotation(annotations, constants));
      } else if (attribute === "RuntimeVisibleParameterAnnotations") method.parameterAnnotations = r.slice(length);
      else if (attribute === "RuntimeVisibleTypeAnnotations") method.typeAnnotations = r.slice(length);
      else if (attribute === "MethodParameters") {
        method.parameters = r.list(r.u1(), () => {
          const name = r.u2();
          return { name: name === 0 ? undefined : constants.utf8(name), flags: r.u2() };
        });
      } else if (attribute === "AnnotationDefault") method.annotationDefault = r.slice(length);
    });
    return method;
  });
  let sourceFile: string | undefined;
  let recordComponents: RecordComponent[] | undefined;
  let typeAnnotations: Uint8Array | undefined;
  let innerClasses: InnerClass[] = [];
  let enclosingMethod: ClassFile["enclosingMethod"];
  let signature: string | undefined;
  let annotations: Uint8Array | undefined;
  let bootstrapMethods: BootstrapMethod[] = [];
  let nestHost: string | undefined;
  let nestMembers: string[] = [];
  let permittedSubclasses: string[] | undefined;
  readAttributes(r, constants, (attribute, length) => {
    if (attribute === "SourceFile") sourceFile = constants.utf8(r.u2());
    else if (attribute === "Signature") signature = constants.utf8(r.u2());
    else if (attribute === "RuntimeVisibleAnnotations") annotations = r.slice(length);
    else if (attribute === "RuntimeVisibleTypeAnnotations") typeAnnotations = r.slice(length);
    else if (attribute === "Record") recordComponents = r.list(r.u2(), () => readRecordComponent(r, constants));
    else if (attribute === "NestMembers") nestMembers = r.list(r.u2(), () => constants.className(r.u2()));
    else if (attribute === "PermittedSubclasses") permittedSubclasses = r.list(r.u2(), () => constants.className(r.u2()));
    else if (attribute === "NestHost") nestHost = constants.className(r.u2());
    else if (attribute === "BootstrapMethods") {
      bootstrapMethods = r.list(r.u2(), () => ({ handleIndex: r.u2(), argumentIndexes: r.list(r.u2(), () => r.u2()) }));
    }
    else if (attribute === "InnerClasses") {
      innerClasses = r.list(r.u2(), () => {
        const [inner, outer, simpleName, innerClassFlags] = [r.u2(), r.u2(), r.u2(), r.u2()];
        return {
          className: constants.className(inner),
          outer: outer === 0 ? null : constants.className(outer),
          simpleName: simpleName === 0 ? null : constants.utf8(simpleName),
          flags: innerClassFlags,
        };
      });
    } else if (attribute === "EnclosingMethod") {
      const className = constants.className(r.u2());
      const index = r.u2();
      enclosingMethod = { className, method: index === 0 ? undefined : constants.nameAndType(index) };
    }
  });
  if (r.at !== r.bytes.length) throw new ClassFormatError("ファイルの末尾に余分なデータがある");
  return {
    major,
    minor,
    flags,
    name,
    superName: superIndex === 0 ? null : constants.className(superIndex),
    interfaces,
    fields,
    methods,
    constants,
    sourceFile,
    recordComponents,
    innerClasses,
    enclosingMethod,
    signature,
    annotations,
    typeAnnotations,
    bootstrapMethods,
    nestHost,
    nestMembers,
    permittedSubclasses,
    isHidden: hiddenSuffix !== undefined,
  };
}

/** メソッドの引数と戻り値の型。1つの型は "I" や "Ljava/lang/String;" や "[[J" の形 */
export function parseDescriptor(descriptor: string): { params: string[]; result: string } {
  const match = /^\(((?:\[*(?:[BCDFIJSZ]|L[^;]+;))*)\)(V|\[*(?:[BCDFIJSZ]|L[^;]+;))$/.exec(descriptor);
  if (!match) throw new ClassFormatError(`メソッドの型が正しくない: ${descriptor}`);
  return { params: match[1]!.match(/\[*(?:[BCDFIJSZ]|L[^;]+;)/g) ?? [], result: match[2]! };
}

function verificationType(type: string): VerificationType {
  switch (type[0]) {
    case "J": return { kind: "long" };
    case "D": return { kind: "double" };
    case "F": return { kind: "float" };
    case "L": return { kind: "object", className: type.slice(1, -1) };
    case "[": return { kind: "object", className: type };
    default: return { kind: "int" };
  }
}
