// バイトコードを命令の列に読み取る (JVM仕様 第6章)。

import { ClassFormatError, type Handler } from "../classfile/parser.ts";

export interface Instruction {
  at: number;
  /** 次の命令の位置 */
  next: number;
  opcode: number;
  /** ローカル変数の番号、定数プールの番号、即値など。命令ごとに意味が違う */
  operand: number;
  /** iincの増分、multianewarrayの次元の数 */
  increment: number;
  /** 分岐先。switchでは先頭がdefault */
  targets: number[];
  /** switchの値。targets[i + 1]に対応する */
  keys: number[];
}

// 命令の後に続くバイト数。-1は長さが変わる命令、-2は存在しない命令
const OPERAND_BYTES = new Int8Array(256).fill(-2);
const set = (from: number, to: number, bytes: number) => OPERAND_BYTES.fill(bytes, from, to + 1);
set(0x00, 0xc9, 0);
set(0x10, 0x10, 1); // bipush
set(0x11, 0x11, 2); // sipush
set(0x12, 0x12, 1); // ldc
set(0x13, 0x14, 2); // ldc_w, ldc2_w
set(0x15, 0x19, 1); // iload など
set(0x36, 0x3a, 1); // istore など
set(0x84, 0x84, 2); // iinc
set(0x99, 0xa8, 2); // if系, goto, jsr
set(0xa9, 0xa9, 1); // ret
set(0xaa, 0xab, -1); // tableswitch, lookupswitch
set(0xb2, 0xb8, 2); // フィールドとメソッド
set(0xb9, 0xba, 4); // invokeinterface, invokedynamic
set(0xbb, 0xbb, 2); // new
set(0xbc, 0xbc, 1); // newarray
set(0xbd, 0xbd, 2); // anewarray
set(0xc0, 0xc1, 2); // checkcast, instanceof
set(0xc4, 0xc4, -1); // wide
set(0xc5, 0xc5, 3); // multianewarray
set(0xc6, 0xc7, 2); // ifnull, ifnonnull
set(0xc8, 0xc9, 4); // goto_w, jsr_w

const isBranch = (opcode: number) =>
  (opcode >= 0x99 && opcode <= 0xa8) || (opcode >= 0xc6 && opcode <= 0xc9);

export function decode(code: Uint8Array): Instruction[] {
  const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const out: Instruction[] = [];
  let at = 0;
  while (at < code.length) {
    const start = at;
    let opcode = view.getUint8(at++);
    let operand = 0;
    let increment = 0;
    const targets: number[] = [];
    const keys: number[] = [];
    const size = OPERAND_BYTES[opcode]!;
    if (size === -2) throw new ClassFormatError(`存在しない命令: 0x${opcode.toString(16)}`);
    if (opcode === 0xaa || opcode === 0xab) {
      at = (at + 3) & ~3;
      const i4 = () => view.getInt32((at += 4) - 4);
      targets.push(start + i4());
      if (opcode === 0xaa) {
        const [low, high] = [i4(), i4()];
        for (let key = low; key <= high; key++) {
          keys.push(key);
          targets.push(start + i4());
        }
      } else {
        for (let n = i4(); n > 0; n--) {
          keys.push(i4());
          targets.push(start + i4());
        }
      }
    } else if (opcode === 0xc4) {
      opcode = view.getUint8(at);
      operand = view.getUint16(at + 1);
      at += 3;
      if (opcode === 0x84) {
        increment = view.getInt16(at);
        at += 2;
      }
    } else if (isBranch(opcode)) {
      targets.push(start + (size === 2 ? view.getInt16(at) : view.getInt32(at)));
      at += size;
    } else {
      if (opcode === 0x10) operand = view.getInt8(at);
      else if (opcode === 0x11) operand = view.getInt16(at);
      else if (opcode === 0x84) {
        operand = view.getUint8(at);
        increment = view.getInt8(at + 1);
      } else if (size === 1) operand = view.getUint8(at);
      else if (size >= 2) operand = view.getUint16(at);
      if (opcode === 0xc5) increment = view.getUint8(at + 2);
      at += size;
    }
    out.push({ at: start, next: at, opcode, operand, increment, targets, keys });
  }
  return out;
}

export const isSwitch = (i: Instruction): boolean => i.opcode === 0xaa || i.opcode === 0xab;
const isGoto = (i: Instruction): boolean => i.opcode === 0xa7 || i.opcode === 0xc8;
export const isReturn = (i: Instruction): boolean => i.opcode >= 0xac && i.opcode <= 0xb1;
/** 次の命令へ続かないか */
const endsFlow = (i: Instruction): boolean => isSwitch(i) || isGoto(i) || isReturn(i) || i.opcode === 0xbf;

/** 途中に分岐も合流もない命令の並び */
export interface Block {
  instructions: Instruction[];
  /**
   * 次に進むブロックの番号。
   * 条件分岐では [成立, 不成立]、switchでは [default, 各値...]、それ以外は高々1つ
   */
  successors: number[];
  /** 中で例外が起きたときに進むブロック。先に書かれたものを優先する */
  handlers: { block: number; catchType: string | null }[];
  /** 分岐先になっているか。その場合はStackMapTableに型が書かれている */
  isTarget: boolean;
  start: number;
}

/** 例外を投げることがある命令か */
const mayThrow = ({ opcode }: Instruction): boolean =>
  opcode === 0x12 || opcode === 0x13 || // 文字列やクラスの定数
  (opcode >= 0x2e && opcode <= 0x35) || (opcode >= 0x4f && opcode <= 0x56) || // 配列の要素
  [0x6c, 0x6d, 0x70, 0x71].includes(opcode) || // 整数の除算と剰余
  (opcode >= 0xb2 && opcode <= 0xc3) || opcode === 0xc5;

/** 入口から届くブロックだけを返す。先頭が入口 */
export function splitBlocks(instructions: Instruction[], handlers: readonly Handler[] = []): Block[] {
  const targets = new Set([...instructions.flatMap((i) => i.targets), ...handlers.map((h) => h.handler)]);
  const starts = new Set([0, ...targets, ...handlers.flatMap((h) => [h.start, h.end])]);
  for (const i of instructions) if (i.targets.length > 0 || endsFlow(i)) starts.add(i.next);

  const indexAt = new Map(instructions.map((i, index) => [i.at, index]));
  const at = (offset: number): number => {
    const index = indexAt.get(offset);
    if (index === undefined) throw new ClassFormatError(`命令の途中か範囲外へ進む: ${offset}`);
    return index;
  };
  const blocks: Block[] = [];
  const numbers = new Map<number, number>();
  const visit = (start: number): number => {
    let number = numbers.get(start);
    if (number === undefined) {
      numbers.set(start, (number = blocks.length));
      blocks.push({ instructions: [], successors: [], handlers: [], isTarget: targets.has(start), start });
    }
    return number;
  };
  visit(0);
  // blocksは途中で伸びる
  for (const block of blocks) {
    let index = at(block.start);
    let last: Instruction;
    do {
      last = instructions[index++]!;
      block.instructions.push(last);
    } while (!endsFlow(last) && last.targets.length === 0 && !starts.has(last.next));
    block.successors = last.targets.map(visit);
    if (!endsFlow(last)) block.successors.push(visit(last.next));
    if (!block.instructions.some(mayThrow)) continue;
    block.handlers = handlers
      .filter((h) => h.start <= block.start && block.start < h.end)
      .map((h) => ({ block: visit(h.handler), catchType: h.catchType }));
  }
  return blocks;
}
