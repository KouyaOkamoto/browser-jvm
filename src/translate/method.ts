// 1つのメソッドのバイトコードを、Wasmの関数の中身に変換する。

import {
  ACC_STATIC,
  parseDescriptor,
  type ClassFile,
  type MemberRef,
  type Method,
  type VerificationType,
} from "../classfile/parser.ts";
import { op, t, type Bytes } from "../wasm/encoder.ts";
import type { ImportName } from "./class.ts";
import { decode, isReturn, isSwitch, splitBlocks, type Block, type Instruction } from "./instructions.ts";
import { emitControlFlow } from "./structure.ts";
import {
  ARRAY,
  ARRAY_DATA,
  ARRAY_LENGTH,
  arrayTypes,
  elementOf,
  kindOf,
  newArray,
  OBJECT,
  wasmType,
  type Element,
  type Kind,
} from "./types.ts";

/** まだ変換できない機能。メッセージはその説明 */
export class UnimplementedError extends Error {}
/** classファイルの型のつじつまが合わない */
export class VerifyError extends Error {}

/** JVMが投げる例外の番号。Wasmのコードは番号だけを渡す */
export const RAISE = { arithmetic: 0, stackOverflow: 1, nullPointer: 2 } as const;

/** フィールドの読み書きに使う構造体 */
export interface FieldAccess {
  type: number;
  index: number;
  /** 詰めて持つ型を読むときの符号の扱い */
  sign: "S" | "U" | undefined;
  /** staticフィールドの入れ物を積む命令 */
  holder: readonly number[];
}

/** メソッドの外にあるものを使う命令を作る */
export interface Linker {
  /** 残りのスタックの大きさを持つi32のグローバル変数 */
  readonly stackLeft: number;
  /** JavaScriptの関数を呼ぶ命令 */
  call(name: ImportName): number[];
  /** まだ対応していない機能に来たことを、メソッド名つきのエラーにする命令 */
  unimplemented(method: Method, reason: string): number[];
  classOf(name: string): number[];
  newObject(name: string): number[];
  newMultiArray(name: string): number[];
  field(target: MemberRef, isStatic: boolean): FieldAccess;
  invokeDirect(target: MemberRef, isStatic: boolean): number[];
  invokeVirtual(target: MemberRef, receiver: readonly number[]): number[];
  invokeInterface(target: MemberRef, receiver: readonly number[]): number[];
  isInstance(name: string): number[];
  raiseCast(name: string, object: readonly number[]): number[];
  checkStore(): number[];
  /** 例外を作るタスクを積む命令を受け取り、その例外を投げる */
  raise(task: readonly number[]): number[];
  stringConstant(utf8Index: number): number[];
  classConstant(name: string): number[];
  /** メソッドハンドルなど、Javaのコードを動かして作る定数。1度だけ作る */
  computedConstant(index: number, kind: Kind): number[];
  /** 呼び出しごとに型の変わるnativeメソッドか。inlineは、その場でWasmの命令にするもの */
  polymorphic(target: MemberRef): "inline" | "linked" | undefined;
  /** MethodHandleのinvokeBasicかlinkToで始まるメソッドを呼ぶ。localsはthisを含む引数 */
  callTarget(name: string, kinds: readonly Kind[], result: string, locals: readonly number[]): number[];
  /** java.lang.invokeが決める相手を呼ぶ。相手は、siteごとに初回だけ問い合わせる */
  callLinked(site: string, constantIndex: number, kinds: readonly Kind[], result: string, locals: readonly number[]): number[];
  /** Javaの例外を表すWasmの例外の種類 */
  readonly thrown: number;
}

export interface TranslatedMethod {
  locals: Bytes[];
  body: number[];
  /** 変換後の位置と、元の命令の位置を交互に並べたもの */
  positions: number[];
}

/** 1回の呼び出しが使うスタックの見積もり (バイト)。実際より小さくならないように選ぶ */
const FRAME_BASE = 96;
const FRAME_VALUE = 12;
/** これより値の多いメソッドは、1段だけで残りのスタックを使い切るおそれがある */
const MAX_VALUES = 30_000;

// 型ごとの命令。添字はiload、iaddなどと同じ int, long, float, double, 参照 の順
const KINDS: readonly Kind[] = ["i", "l", "f", "d", "a"];
const ARITHMETIC: readonly (readonly (readonly number[] | undefined)[])[] = [
  [op.i32Add, op.i64Add, op.f32Add, op.f64Add],
  [op.i32Sub, op.i64Sub, op.f32Sub, op.f64Sub],
  [op.i32Mul, op.i64Mul, op.f32Mul, op.f64Mul],
  [undefined, undefined, op.f32Div, op.f64Div],
];
/** ialoadからsaload、iastoreからsastoreまでと同じ順 */
const ARRAY_ELEMENTS: readonly Element[] = ["I", "J", "F", "D", "L", "B", "C", "S"];
/** newarrayの番号 (4から11) が表す型 */
const PRIMITIVE_ARRAYS = ["Z", "C", "F", "D", "B", "S", "I", "J"] as const;
const SHIFTS = [[op.i32Shl, op.i64Shl], [op.i32ShrS, op.i64ShrS], [op.i32ShrU, op.i64ShrU]] as const;
const LOGIC = [[op.i32And, op.i64And], [op.i32Or, op.i64Or], [op.i32Xor, op.i64Xor]] as const;
/** i2lからi2sまで (0x85-0x93)。[元、先、命令] */
const CONVERSIONS: readonly (readonly [Kind, Kind, readonly number[]])[] = [
  ["i", "l", op.i64ExtendI32S], ["i", "f", op.f32ConvertI32S], ["i", "d", op.f64ConvertI32S],
  ["l", "i", op.i32WrapI64], ["l", "f", op.f32ConvertI64S], ["l", "d", op.f64ConvertI64S],
  ["f", "i", op.i32TruncSatF32S], ["f", "l", op.i64TruncSatF32S], ["f", "d", op.f64PromoteF32],
  ["d", "i", op.i32TruncSatF64S], ["d", "l", op.i64TruncSatF64S], ["d", "f", op.f32DemoteF64],
  ["i", "i", op.i32Extend8S], ["i", "i", [...op.i32Const(0xffff), ...op.i32And]], ["i", "i", op.i32Extend16S],
];
/** ifeqからifleまで、if_icmpeqからif_icmpleまでと同じ順 */
const COMPARISONS = [op.i32Eq, op.i32Ne, op.i32LtS, op.i32GeS, op.i32GtS, op.i32LeS] as const;

const bitsOfFloat = (value: number) => new DataView(Float32Array.of(value).buffer).getUint32(0, true);
const bitsOfDouble = (value: number) => new DataView(Float64Array.of(value).buffer).getBigUint64(0, true);

const isWide = (kind: Kind) => kind === "l" || kind === "d";

function kindOfVerification(type: VerificationType): Kind | undefined {
  switch (type.kind) {
    case "top": return undefined;
    case "int": return "i";
    case "long": return "l";
    case "float": return "f";
    case "double": return "d";
    default: return "a";
  }
}

/** ブロックの入口での型。localsの添字はJavaのローカル変数の番号 */
interface State {
  locals: (Kind | undefined)[];
  stack: Kind[];
}

/** longとdoubleは番号を2つ使う */
function expandLocals(kinds: readonly (Kind | undefined)[]): (Kind | undefined)[] {
  return kinds.flatMap((kind) => (kind && isWide(kind) ? [kind, undefined] : [kind]));
}

export function translateMethod(
  owner: ClassFile,
  method: Method,
  linker: Linker,
  options: { alwaysDispatch?: boolean } = {},
): TranslatedMethod {
  return new MethodTranslator(owner, method, linker).translate(options.alwaysDispatch ?? false);
}

class MethodTranslator {
  readonly out: number[] = [];
  readonly #owner: ClassFile;
  readonly #method: Method;
  readonly #linker: Linker;
  readonly #result: string;
  readonly #isStatic: boolean;
  /** thisを含む */
  readonly #params: Kind[];
  readonly #locals: Bytes[] = [];
  /** Javaの変数やスタックの位置と型の組から、Wasmのローカル変数の番号へ */
  readonly #localNumbers = new Map<string, number>();
  readonly #states = new Map<number, State>();
  #blocks: Block[] = [];
  #state: State = { locals: [], stack: [] };
  /** 今の命令で使った一時変数の数 */
  #temporaries = 0;
  /** 入口での残りのスタックの大きさを持つ変数。ほかのメソッドを呼ばなければない */
  #savedStack: number | undefined;
  /** このメソッドの分を引いた後の、残りのスタックの大きさ。例外を捕まえたときに戻す */
  #enteredStack: number | undefined;
  readonly #positions: number[] = [];

  constructor(owner: ClassFile, method: Method, linker: Linker) {
    this.#owner = owner;
    this.#method = method;
    this.#linker = linker;
    const { params, result } = parseDescriptor(method.descriptor);
    this.#isStatic = (method.flags & ACC_STATIC) !== 0;
    this.#params = [...(this.#isStatic ? [] : ["a" as const]), ...params.map(kindOf)];
    this.#result = result;
  }

  translate(alwaysDispatch: boolean): TranslatedMethod {
    const code = this.#method.code!;
    if (this.#owner.major < 50) throw new UnimplementedError("StackMapTableを使わない古いclassファイル");

    let slot = 0;
    this.#params.forEach((kind, i) => {
      this.#localNumbers.set(`local ${slot} ${kind}`, i);
      slot += isWide(kind) ? 2 : 1;
    });
    this.#blocks = splitBlocks(decode(code.bytes), code.handlers);
    const callsMethod = this.#blocks.some((b) => b.instructions.some((i) => i.opcode >= 0xb6 && i.opcode <= 0xba));
    if (callsMethod || code.handlers.length > 0) this.#savedStack = this.#newLocal(t.i32);
    if (code.handlers.length > 0) this.#enteredStack = this.#newLocal(t.i32);
    for (const frame of code.frames) {
      this.#states.set(frame.offset, {
        locals: expandLocals(frame.locals.map(kindOfVerification)),
        stack: frame.stack.map((type) => {
          const kind = kindOfVerification(type);
          if (!kind) throw new VerifyError("スタックにtopがある");
          return kind;
        }),
      });
    }
    const entry: State = { locals: expandLocals(this.#params), stack: [] };
    // 先頭がループの先頭でもあれば、型はStackMapTableに書かれている
    if (this.#states.has(0)) this.#checkFlow(entry, this.#blocks[0]!);
    else this.#states.set(0, entry);

    emitControlFlow(
      this.#blocks,
      {
        out: this.out,
        emit: (block, jump) => this.#emitBlock(this.#blocks[block]!, jump),
        newLocal: () => this.#newLocal(t.i32),
      },
      alwaysDispatch,
    );
    const values = this.#params.length + this.#locals.length + code.maxStack;
    if (values > MAX_VALUES) throw new UnimplementedError(`ローカル変数とスタックが多すぎるメソッド (${values}個)`);
    const check = this.#stackCheck(values);
    const positions = this.#positions.map((value, i) => (i % 2 === 0 ? value + check.length : value));
    return { locals: this.#locals, body: check.concat(this.out), positions };
  }

  /**
   * 呼び出しのたびに残りのスタックを減らし、なくなったらStackOverflowErrorにする。
   * Wasm自身のスタックが尽きると、Javaの例外にできないため
   */
  #stackCheck(values: number): number[] {
    if (this.#savedStack === undefined) return [];
    const { stackLeft } = this.#linker;
    return [
      ...op.globalGet(stackLeft), ...op.localTee(this.#savedStack),
      ...op.i32Const(FRAME_BASE + FRAME_VALUE * values), ...op.i32Sub,
      ...(this.#enteredStack === undefined ? [] : op.localTee(this.#enteredStack)),
      ...op.globalSet(stackLeft),
      ...op.globalGet(stackLeft), ...op.i32Const(0), ...op.i32LtS,
      ...op.ifStart(), ...this.#raise("stackOverflow"), ...op.end,
    ];
  }

  #newLocal(type: Bytes): number {
    this.#locals.push(type);
    return this.#params.length + this.#locals.length - 1;
  }

  #named(name: string, kind: Kind): number {
    const key = `${name} ${kind}`;
    let number = this.#localNumbers.get(key);
    if (number === undefined) this.#localNumbers.set(key, (number = this.#newLocal(wasmType[kind])));
    return number;
  }

  #temporary(kind: Kind): number {
    return this.#named(`temporary ${this.#temporaries++}`, kind);
  }

  #emit(...parts: (readonly number[])[]): void {
    for (const part of parts) for (const byte of part) this.out.push(byte);
  }

  #push(kind: Kind): void {
    this.#state.stack.push(kind);
  }

  #pop(expected: Kind): void {
    const kind = this.#state.stack.pop();
    if (kind !== expected) throw new VerifyError(`スタックの型が違う: 期待 ${expected} / 実際 ${kind}`);
  }

  /** 進む先の型と合うことを確かめる。書かれていなければ、今の型を引き継ぐ */
  #checkFlow(from: State, to: Block): void {
    const expected = this.#states.get(to.start);
    if (!expected) {
      if (to.isTarget) throw new VerifyError(`分岐先の型がStackMapTableにない: ${to.start}`);
      this.#states.set(to.start, { locals: [...from.locals], stack: [...from.stack] });
      return;
    }
    const matches =
      expected.stack.length === from.stack.length &&
      expected.stack.every((kind, i) => kind === from.stack[i]) &&
      expected.locals.every((kind, i) => kind === undefined || kind === from.locals[i]);
    if (!matches) throw new VerifyError(`分岐先の型が合わない: ${to.start}`);
  }

  #emitBlock(block: Block, jump: (handler: number, nesting: number) => number[]): void {
    const entry = this.#states.get(block.start);
    if (!entry) throw new VerifyError(`型が分からない: ${block.start}`);
    if (block.handlers.length === 0) return this.#emitBlockBody(block, entry);
    // 分岐の条件は、外側のblockの結果として残す
    const result = block.successors.length > 1 ? t.i32 : undefined;
    this.#emit(result ? op.blockResult(result) : op.blockStart);
    this.#emit(op.blockResult(wasmType.a), op.tryTable(this.#linker.thrown, 0, result));
    const check = (locals: State["locals"]) => {
      for (const { block: handler } of block.handlers) this.#checkFlow({ locals, stack: ["a"] }, this.#blocks[handler]!);
    };
    check(entry.locals);
    this.#emitBlockBody(block, entry);
    check(this.#state.locals);
    this.#emit(op.end, op.br(1), op.end);

    const exception = this.#named("stack 0", "a");
    this.#emit(op.localSet(exception), op.localGet(this.#enteredStack!), op.globalSet(this.#linker.stackLeft));
    for (const { block: handler, catchType } of block.handlers) {
      if (catchType === null) this.#emit(jump(handler, 1));
      else {
        this.#emit(op.localGet(exception), this.#linker.isInstance(catchType));
        this.#emit(op.ifStart(), jump(handler, 2), op.end);
      }
    }
    this.#emit(op.localGet(exception), op.throw(this.#linker.thrown), op.end);
  }

  #emitBlockBody(block: Block, entry: State): void {
    this.#state = { locals: [...entry.locals], stack: [...entry.stack] };
    entry.stack.forEach((kind, i) => this.#emit(op.localGet(this.#named(`stack ${i}`, kind))));

    const last = block.instructions.at(-1)!;
    for (const instruction of block.instructions) {
      this.#temporaries = 0;
      this.#positions.push(this.out.length, instruction.at);
      if (instruction === last && instruction.targets.length > 0) this.#emitBranch(instruction, block.successors.length);
      else this.#emitInstruction(instruction);
    }
    if (isReturn(last)) return;
    if (last.targets.length === 0 && block.successors.length > 0) this.#spill();
    for (const successor of block.successors) this.#checkFlow(this.#state, this.#blocks[successor]!);
  }

  /** スタックに残った値を、次のブロックのためにローカル変数へ移す */
  #spill(): void {
    for (let i = this.#state.stack.length - 1; i >= 0; i--) {
      this.#emit(op.localSet(this.#named(`stack ${i}`, this.#state.stack[i]!)));
    }
  }

  #emitBranch(instruction: Instruction, successors: number): void {
    const { opcode } = instruction;
    if (isSwitch(instruction)) {
      this.#pop("i");
      if (successors === 1) this.#emit(op.drop);
      else this.#emitSwitchKey(instruction);
    } else if (opcode >= 0x99 && opcode <= 0x9e) {
      this.#pop("i");
      this.#emit(op.i32Const(0), COMPARISONS[opcode - 0x99]!);
    } else if (opcode >= 0x9f && opcode <= 0xa4) {
      this.#pop("i");
      this.#pop("i");
      this.#emit(COMPARISONS[opcode - 0x9f]!);
    } else if (opcode === 0xc6 || opcode === 0xc7) {
      this.#pop("a");
      this.#emit(op.refIsNull, opcode === 0xc7 ? op.i32Eqz : []);
    } else if (opcode === 0xa5 || opcode === 0xa6) {
      this.#pop("a");
      this.#pop("a");
      this.#emit(op.refEq, opcode === 0xa6 ? op.i32Eqz : []);
    } else if (opcode !== 0xa7 && opcode !== 0xc8) throw new UnimplementedError(describeOpcode(opcode));

    if (successors === 1 || this.#state.stack.length === 0) this.#spill();
    else {
      const condition = this.#temporary("i");
      this.#emit(op.localSet(condition));
      this.#spill();
      this.#emit(op.localGet(condition));
    }
  }

  /** switchの値を、行き先の番号に変える */
  #emitSwitchKey({ keys }: Instruction): void {
    if (keys.some((key, i) => i > 0 && key <= keys[i - 1]!)) throw new VerifyError("switchの値が小さい順に並んでいない");
    if (keys.length === 1) {
      // 行き先が2つなら、先頭のdefaultへ進む条件を残す
      this.#emit(op.i32Const(keys[0]!), op.i32Ne);
      return;
    }
    const key = this.#temporary("i");
    this.#emit(op.localSet(key));
    this.#searchKey(key, keys, 0, keys.length);
  }

  /** 続いた値は引き算で、離れた値は二分探索で番号にする */
  #searchKey(key: number, keys: readonly number[], from: number, to: number): void {
    const first = keys[from]!;
    if (keys[to - 1]! - first === to - 1 - from) {
      // 範囲外は0 (default) にする
      this.#emit(
        op.localGet(key), op.i32Const(first), op.i32Sub, op.i32Const(from + 1), op.i32Add,
        op.i32Const(0),
        op.localGet(key), op.i32Const(first), op.i32GeS,
        op.localGet(key), op.i32Const(keys[to - 1]!), op.i32LeS,
        op.i32And, op.select,
      );
      return;
    }
    const middle = (from + to) >> 1;
    this.#emit(op.localGet(key), op.i32Const(keys[middle]!), op.i32LtS, op.ifStart(t.i32));
    this.#searchKey(key, keys, from, middle);
    this.#emit(op.else);
    this.#searchKey(key, keys, middle, to);
    this.#emit(op.end);
  }

  #emitInstruction(instruction: Instruction): void {
    const { opcode, operand } = instruction;
    if (opcode === 0x00) return;
    if (opcode <= 0x14) this.#emitConstant(opcode, operand);
    else if (opcode <= 0x19) this.#load(operand, KINDS[opcode - 0x15]!);
    else if (opcode <= 0x2d) this.#load((opcode - 0x1a) & 3, KINDS[(opcode - 0x1a) >> 2]!);
    else if (opcode >= 0x36 && opcode <= 0x3a) this.#store(operand, KINDS[opcode - 0x36]!);
    else if (opcode >= 0x3b && opcode <= 0x4e) this.#store((opcode - 0x3b) & 3, KINDS[(opcode - 0x3b) >> 2]!);
    else if (opcode >= 0x57 && opcode <= 0x5f) this.#emitStackOperation(opcode);
    else if (opcode >= 0x60 && opcode <= 0x77) this.#emitArithmetic((opcode - 0x60) >> 2, KINDS[opcode & 3]!);
    else if (opcode >= 0x78 && opcode <= 0x83) this.#emitBitwise(opcode);
    else if (opcode === 0x84) {
      this.#load(operand, "i");
      this.#emit(op.i32Const(instruction.increment), op.i32Add);
      this.#store(operand, "i");
    } else if (opcode >= 0x85 && opcode <= 0x93) {
      const [from, to, bytes] = CONVERSIONS[opcode - 0x85]!;
      this.#pop(from);
      this.#emit(bytes);
      this.#push(to);
    } else if (opcode >= 0x94 && opcode <= 0x98) this.#emitCompare(opcode);
    else if (isReturn(instruction)) this.#emitReturn(opcode);
    else if (opcode >= 0x2e && opcode <= 0x35) this.#emitArrayLoad(ARRAY_ELEMENTS[opcode - 0x2e]!);
    else if (opcode >= 0x4f && opcode <= 0x56) this.#emitArrayStore(ARRAY_ELEMENTS[opcode - 0x4f]!);
    else if (opcode === 0xb2 || opcode === 0xb4) this.#emitGetField(this.#owner.constants.member(operand), opcode === 0xb2);
    else if (opcode === 0xb3 || opcode === 0xb5) this.#emitPutField(this.#owner.constants.member(operand), opcode === 0xb3);
    else if (opcode >= 0xb6 && opcode <= 0xb9) this.#invoke(opcode, operand);
    else if (opcode === 0xba) this.#emitInvokeDynamic(operand, instruction.at);
    else if (opcode === 0xbb) {
      this.#emit(this.#linker.newObject(this.#owner.constants.className(operand)));
      this.#push("a");
    } else if (opcode === 0xbc) this.#emitNewArray(`[${PRIMITIVE_ARRAYS[operand - 4]!}`);
    else if (opcode === 0xbd) this.#emitNewArray(arrayOf(this.#owner.constants.className(operand)));
    else if (opcode === 0xc5) {
      const dimensions = this.#takeKinds(Array.from({ length: instruction.increment }, () => "i" as const));
      for (const { local } of dimensions) this.#emit(op.localGet(local), this.#linker.call("pushDimension"));
      this.#emit(this.#linker.newMultiArray(this.#owner.constants.className(operand)));
      this.#push("a");
    } else if (opcode === 0xbe) {
      const [array] = this.#takeKinds(["a"]);
      this.#checkNull(array!.local);
      this.#emit(op.localGet(array!.local), op.refCast(ARRAY), op.structGet(ARRAY, ARRAY_LENGTH));
      this.#push("i");
    } else if (opcode === 0xc0 || opcode === 0xc1) this.#emitTypeCheck(opcode === 0xc0, this.#owner.constants.className(operand));
    else if (opcode === 0xbf) {
      const [exception] = this.#takeKinds(["a"]);
      this.#checkNull(exception!.local);
      this.#emit(op.localGet(exception!.local), op.throw(this.#linker.thrown));
    } else if (opcode === 0xc2 || opcode === 0xc3) {
      // スレッドが1つの間は、ロックは必ず取れる。取り合いはスレッドと一緒に作る (docs/adr/0005-exceptions.md)
      const [lock] = this.#takeKinds(["a"]);
      this.#checkNull(lock!.local);
    } else throw new UnimplementedError(describeOpcode(opcode));
  }

  #emitConstant(opcode: number, operand: number): void {
    const constant = (kind: Kind, bytes: readonly number[]) => {
      this.#emit(bytes);
      this.#push(kind);
    };
    if (opcode === 0x01) constant("a", op.refNull(OBJECT));
    else if (opcode <= 0x08) constant("i", op.i32Const(opcode - 0x03));
    else if (opcode <= 0x0a) constant("l", op.i64Const(BigInt(opcode - 0x09)));
    else if (opcode <= 0x0d) constant("f", op.f32Const(bitsOfFloat(opcode - 0x0b)));
    else if (opcode <= 0x0f) constant("d", op.f64Const(bitsOfDouble(opcode - 0x0e)));
    else if (opcode <= 0x11) constant("i", op.i32Const(operand));
    else {
      const entry = this.#owner.constants.get(operand);
      switch (entry.tag) {
        case "int": return constant("i", op.i32Const(entry.value));
        case "long": return constant("l", op.i64Const(entry.value));
        case "float": return constant("f", op.f32Const(entry.bits));
        case "double": return constant("d", op.f64Const(entry.bits));
        case "string": return constant("a", this.#linker.stringConstant(entry.index));
        case "class": return constant("a", this.#linker.classConstant(this.#owner.constants.className(operand)));
        case "methodHandle": case "methodType": return constant("a", this.#linker.computedConstant(operand, "a"));
        case "dynamic": {
          const kind = kindOf(this.#owner.constants.nameAndType(entry.nameAndTypeIndex).descriptor);
          return constant(kind, this.#linker.computedConstant(operand, kind));
        }
        default: throw new VerifyError(`積めない定数の種類: ${entry.tag}`);
      }
    }
  }

  #load(slot: number, kind: Kind): void {
    if (this.#state.locals[slot] !== kind) throw new VerifyError(`ローカル変数${slot}の型が違う`);
    this.#emit(op.localGet(this.#named(`local ${slot}`, kind)));
    this.#push(kind);
  }

  #store(slot: number, kind: Kind): void {
    this.#pop(kind);
    this.#emit(op.localSet(this.#named(`local ${slot}`, kind)));
    const { locals } = this.#state;
    // longかdoubleの後半を上書きすると、前半も使えなくなる
    const before = locals[slot - 1];
    if (before && isWide(before)) locals[slot - 1] = undefined;
    locals[slot] = kind;
    if (isWide(kind)) locals[slot + 1] = undefined;
  }

  /** スタックの上から、指定した大きさだけ一時変数に取る。longとdoubleの大きさは2 */
  #take(size: number): { kind: Kind; local: number }[] {
    const taken: { kind: Kind; local: number }[] = [];
    while (size > 0) {
      const kind = this.#state.stack.pop();
      if (!kind) throw new VerifyError("スタックが足りない");
      const local = this.#temporary(kind);
      this.#emit(op.localSet(local));
      taken.unshift({ kind, local });
      size -= isWide(kind) ? 2 : 1;
    }
    if (size < 0) throw new VerifyError("longかdoubleの途中で分けようとした");
    return taken;
  }

  #give(...groups: { kind: Kind; local: number }[][]): void {
    for (const { kind, local } of groups.flat()) {
      this.#emit(op.localGet(local));
      this.#push(kind);
    }
  }

  #emitStackOperation(opcode: number): void {
    switch (opcode) {
      case 0x57: this.#take(1); return; // pop
      case 0x58: this.#take(2); return; // pop2
      case 0x5f: { // swap
        const top = this.#take(1);
        this.#give(top, this.#take(1));
        return;
      }
    }
    // dup、dup_x1、dup_x2、dup2、dup2_x1、dup2_x2
    const copied = this.#take(opcode <= 0x5b ? 1 : 2);
    const under = (opcode - 0x59) % 3;
    const skipped = under === 0 ? [] : this.#take(under);
    this.#give(copied, skipped, copied);
  }

  /** add、sub、mul、div、rem、negの順 */
  #emitArithmetic(operation: number, kind: Kind): void {
    this.#pop(kind);
    if (operation === 5) {
      if (kind === "f") this.#emit(op.f32Neg);
      else if (kind === "d") this.#emit(op.f64Neg);
      else {
        const value = this.#temporary(kind);
        this.#emit(op.localSet(value));
        if (kind === "i") this.#emit(op.i32Const(0), op.localGet(value), op.i32Sub);
        else this.#emit(op.i64Const(0n), op.localGet(value), op.i64Sub);
      }
      this.#push(kind);
      return;
    }
    this.#pop(kind);
    const simple = ARITHMETIC[operation]?.[KINDS.indexOf(kind)];
    if (simple) this.#emit(simple);
    else if (kind === "i" || kind === "l") this.#emitIntegerDivision(operation === 3, kind);
    else if (kind === "d") this.#emit(this.#linker.call("remainder"));
    else {
      // floatの剰余はdoubleで正確に求まり、結果もfloatで正確に表せる
      const divisor = this.#temporary("f");
      this.#emit(op.localSet(divisor), op.f64PromoteF32, op.localGet(divisor), op.f64PromoteF32);
      this.#emit(this.#linker.call("remainder"), op.f32DemoteF64);
    }
    this.#push(kind);
  }

  /** Wasmの除算は、0で割るときと最小値を-1で割るときにトラップするので、先に調べる */
  #emitIntegerDivision(isDivision: boolean, kind: "i" | "l"): void {
    const [dividend, divisor] = [this.#temporary(kind), this.#temporary(kind)];
    const int = kind === "i";
    this.#emit(
      op.localSet(divisor), op.localSet(dividend),
      op.localGet(divisor), int ? op.i32Eqz : op.i64Eqz,
      op.ifStart(), this.#raise("arithmetic"), op.end,
    );
    const operands = [...op.localGet(dividend), ...op.localGet(divisor)];
    // 剰余は、最小値を-1で割ってもトラップせずに0になる
    if (!isDivision) return this.#emit(operands, int ? op.i32RemS : op.i64RemS);
    this.#emit(
      op.localGet(divisor), int ? op.i32Const(-1) : op.i64Const(-1n), int ? op.i32Eq : op.i64Eq,
      op.ifStart(wasmType[kind]),
      int ? op.i32Const(0) : op.i64Const(0n), op.localGet(dividend), int ? op.i32Sub : op.i64Sub,
      op.else,
      operands, int ? op.i32DivS : op.i64DivS,
      op.end,
    );
  }

  #emitBitwise(opcode: number): void {
    const long = (opcode & 1) as 0 | 1;
    const kind = long ? "l" : "i";
    if (opcode <= 0x7d) {
      // シフトの量は、longでもint。上位のビットはWasmでもJavaと同じように無視される
      this.#pop("i");
      if (long) this.#emit(op.i64ExtendI32U);
      this.#pop(kind);
      this.#emit(SHIFTS[(opcode - 0x78) >> 1]![long]);
    } else {
      this.#pop(kind);
      this.#pop(kind);
      this.#emit(LOGIC[(opcode - 0x7e) >> 1]![long]);
    }
    this.#push(kind);
  }

  /** 大きければ1、等しければ0、小さければ-1。NaNは、末尾がlの命令なら-1、gなら1 */
  #emitCompare(opcode: number): void {
    const kind: Kind = opcode === 0x94 ? "l" : opcode <= 0x96 ? "f" : "d";
    this.#pop(kind);
    this.#pop(kind);
    const [a, b] = [this.#temporary(kind), this.#temporary(kind)];
    const operands = [...op.localGet(a), ...op.localGet(b)];
    this.#emit(op.localSet(b), op.localSet(a));
    if (kind === "l") this.#emit(operands, op.i64GtS, operands, op.i64LtS, op.i32Sub);
    else {
      const [lt, gt, le, ge] =
        kind === "f" ? [op.f32Lt, op.f32Gt, op.f32Le, op.f32Ge] : [op.f64Lt, op.f64Gt, op.f64Le, op.f64Ge];
      const nanIsLess = opcode === 0x95 || opcode === 0x97;
      if (nanIsLess) this.#emit(operands, gt, operands, ge, op.i32Eqz, op.i32Sub);
      else this.#emit(operands, le, op.i32Eqz, operands, lt, op.i32Sub);
    }
    this.#push("i");
  }

  #emitReturn(opcode: number): void {
    if (opcode !== 0xb1) {
      const kind = KINDS[opcode - 0xac]!;
      if (this.#result === "V" || kindOf(this.#result) !== kind) throw new VerifyError("戻り値の型が違う");
      this.#pop(kind);
      // 幅の狭い型は、戻るときに切り詰める (JVM仕様のireturn)
      if (this.#result === "Z") this.#emit(op.i32Const(1), op.i32And);
      else if (this.#result === "B") this.#emit(op.i32Extend8S);
      else if (this.#result === "S") this.#emit(op.i32Extend16S);
      else if (this.#result === "C") this.#emit(op.i32Const(0xffff), op.i32And);
    } else if (this.#result !== "V") throw new VerifyError("戻り値がない");
    if (this.#savedStack !== undefined) {
      this.#emit(op.localGet(this.#savedStack), op.globalSet(this.#linker.stackLeft));
    }
    this.#emit(op.return);
  }

  /** スタックの上の値を一時変数に移す。kindsは積んだ順 */
  #takeKinds(kinds: readonly Kind[]): { kind: Kind; local: number }[] {
    return kinds
      .toReversed()
      .map((kind) => {
        this.#pop(kind);
        const local = this.#temporary(kind);
        this.#emit(op.localSet(local));
        return { kind, local };
      })
      .reverse();
  }

  #raise(kind: keyof typeof RAISE): number[] {
    return this.#linker.raise([...op.i32Const(RAISE[kind]), ...this.#linker.call("raise")]);
  }

  /** nullを使うとWasmはトラップし、Javaの例外にできない。先に調べる */
  #checkNull(local: number): void {
    this.#emit(op.localGet(local), op.refIsNull, op.ifStart(), this.#raise("nullPointer"), op.end);
  }

  #emitGetField(target: MemberRef, isStatic: boolean): void {
    const { type, index, sign, holder } = this.#linker.field(target, isStatic);
    if (isStatic) this.#emit(holder);
    else {
      const [object] = this.#takeKinds(["a"]);
      this.#checkNull(object!.local);
      this.#emit(op.localGet(object!.local), op.refCast(type));
    }
    this.#emit(sign === "S" ? op.structGetS(type, index) : sign === "U" ? op.structGetU(type, index) : op.structGet(type, index));
    this.#push(kindOf(target.descriptor));
  }

  #emitPutField(target: MemberRef, isStatic: boolean): void {
    const { type, index, holder } = this.#linker.field(target, isStatic);
    const [value] = this.#takeKinds([kindOf(target.descriptor)]);
    if (isStatic) this.#emit(holder);
    else {
      const [object] = this.#takeKinds(["a"]);
      this.#checkNull(object!.local);
      this.#emit(op.localGet(object!.local), op.refCast(type));
    }
    this.#emit(op.localGet(value!.local));
    // 8ビットや16ビットの型は、書き込むときにWasmが切り詰める。booleanだけは1ビットにする
    if (target.descriptor === "Z") this.#emit(op.i32Const(1), op.i32And);
    this.#emit(op.structSet(type, index));
  }

  #invoke(opcode: number, operand: number): void {
    const target = this.#owner.constants.member(operand);
    const { params, result } = parseDescriptor(target.descriptor);
    const kinds = params.map(kindOf);
    const polymorphic = this.#linker.polymorphic(target);
    if (polymorphic) return this.#invokePolymorphic(polymorphic, operand, target.name, opcode === 0xb8 ? kinds : ["a", ...kinds], result);
    const receives = () => {
      const args = this.#takeKinds(kinds);
      const [receiver] = this.#takeKinds(["a"]);
      this.#checkNull(receiver!.local);
      for (const { local } of [receiver!, ...args]) this.#emit(op.localGet(local));
      return op.localGet(receiver!.local);
    };
    if (opcode === 0xb8) {
      for (const kind of kinds.toReversed()) this.#pop(kind);
      this.#emit(this.#linker.invokeDirect(target, true));
    } else if (opcode === 0xb7) {
      // コンストラクタの相手は、作ったばかりのオブジェクトかthisなのでnullではない
      if (target.name === "<init>") for (const kind of ["a" as const, ...kinds].toReversed()) this.#pop(kind);
      else receives();
      this.#emit(this.#linker.invokeDirect(target, false));
    } else if (target.className.startsWith("[")) {
      const receiver = receives();
      if (target.name === "clone") this.#emit(this.#linker.call("cloneArray"));
      // 配列のそのほかのメソッドは、java.lang.Objectのもの
      else this.#emit(this.#linker.invokeVirtual({ ...target, className: "java/lang/Object" }, receiver));
    } else if (opcode === 0xb9) this.#emit(this.#linker.invokeInterface(target, receives()));
    else this.#emit(this.#linker.invokeVirtual(target, receives()));
    if (result !== "V") this.#push(kindOf(result));
  }

  #invokePolymorphic(how: "inline" | "linked", operand: number, name: string, kinds: readonly Kind[], result: string): void {
    const locals = this.#takeKinds(kinds).map(({ local }) => local);
    if (name !== "linkToStatic") this.#checkNull(locals[0]!);
    if (how === "linked") this.#emit(this.#linker.callLinked(`polymorphic ${operand}`, operand, kinds, result, locals));
    else {
      if (name !== "invokeBasic") this.#checkNull(locals.at(-1)!);
      this.#emit(this.#linker.callTarget(name, kinds, result, locals));
    }
    if (result !== "V") this.#push(kindOf(result));
  }

  /** 同じ定数を使っていても、命令ごとに別々に結び付ける (JVM仕様 6.5) */
  #emitInvokeDynamic(operand: number, at: number): void {
    const entry = this.#owner.constants.get(operand);
    if (entry.tag !== "invokeDynamic") throw new VerifyError(`invokedynamicの定数の種類が正しくない: ${entry.tag}`);
    const { params, result } = parseDescriptor(this.#owner.constants.nameAndType(entry.nameAndTypeIndex).descriptor);
    const kinds = params.map(kindOf);
    const locals = this.#takeKinds(kinds).map(({ local }) => local);
    const { name, descriptor } = this.#method;
    this.#emit(this.#linker.callLinked(`dynamic ${name}${descriptor} ${at}`, operand, kinds, result, locals));
    if (result !== "V") this.#push(kindOf(result));
  }

  #emitNewArray(name: string): void {
    const [length] = this.#takeKinds(["i"]);
    this.#emit(op.localGet(length!.local), op.i32Const(0), op.i32LtS);
    this.#emit(op.ifStart(), this.#linker.raise([...op.localGet(length!.local), ...this.#linker.call("raiseNegativeSize")]), op.end);
    this.#emit(this.#linker.classOf(name), newArray(elementOf(name.slice(1)), length!.local));
    this.#push("a");
  }

  /** nullと範囲を調べ、要素の並びを入れたローカル変数を返す */
  #checkElement(element: Element, array: number, index: number): number {
    const { object, data } = arrayTypes(element);
    const key = `elements ${element}`;
    let elements = this.#localNumbers.get(key);
    if (elements === undefined) this.#localNumbers.set(key, (elements = this.#newLocal(t.refNull(data))));
    const length = [...op.localGet(elements), ...op.arrayLen];
    this.#checkNull(array);
    this.#emit(op.localGet(array), op.refCast(object), op.structGet(object, ARRAY_DATA), op.localSet(elements));
    this.#emit(op.localGet(index), length, op.i32GeU);
    this.#emit(op.ifStart(), this.#linker.raise([...op.localGet(index), ...length, ...this.#linker.call("raiseIndex")]), op.end);
    return elements;
  }

  #emitArrayLoad(element: Element): void {
    const [array, index] = this.#takeKinds(["a", "i"]);
    const elements = this.#checkElement(element, array!.local, index!.local);
    const { data } = arrayTypes(element);
    this.#emit(op.localGet(elements), op.localGet(index!.local));
    // baloadはbooleanの配列にも使うが、中身は0か1なので符号の扱いで変わらない
    this.#emit(element === "B" || element === "S" ? op.arrayGetS(data) : element === "C" ? op.arrayGetU(data) : op.arrayGet(data));
    this.#push(kindOf(element));
  }

  #emitArrayStore(element: Element): void {
    const [array, index, value] = this.#takeKinds(["a", "i", kindOf(element)]);
    const elements = this.#checkElement(element, array!.local, index!.local);
    if (element === "L") {
      this.#emit(op.localGet(value!.local), op.refIsNull, op.i32Eqz);
      this.#emit(op.ifStart(), op.localGet(array!.local), op.localGet(value!.local), this.#linker.checkStore(), op.end);
    }
    this.#emit(op.localGet(elements), op.localGet(index!.local), op.localGet(value!.local), op.arraySet(arrayTypes(element).data));
  }

  /** checkcastかinstanceof */
  #emitTypeCheck(isCast: boolean, name: string): void {
    const [object] = this.#takeKinds(["a"]);
    const value = op.localGet(object!.local);
    if (isCast) {
      this.#emit(value, op.refIsNull, op.i32Eqz, op.ifStart(), value, this.#linker.isInstance(name), op.i32Eqz);
      this.#emit(op.ifStart(), this.#linker.raiseCast(name, value), op.end, op.end, value);
      this.#push("a");
    } else {
      this.#emit(value, op.refIsNull, op.ifStart(t.i32), op.i32Const(0), op.else, value, this.#linker.isInstance(name), op.end);
      this.#push("i");
    }
  }
}

/** クラスの名前から、それを要素とする配列の名前を作る */
const arrayOf = (name: string) => (name.startsWith("[") ? `[${name}` : `[L${name};`);
const describeOpcode = (opcode: number) => `命令0x${opcode.toString(16).padStart(2, "0")}`;
