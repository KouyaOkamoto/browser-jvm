// NullPointerExceptionのメッセージを作る。形はJEP 358 (Helpful NullPointerExceptions) に従う。
// 例外が起きた命令で何がnullだったかを、バイトコードをたどって調べる。

import { ACC_STATIC, parseDescriptor, type ClassFile, type Method } from "../classfile/parser.ts";
import { decode, type Instruction } from "./instructions.ts";

/** 値を積んだ命令の位置。合流で食い違うなど、決められなければundefined */
type Source = number | undefined;

/** 命令の直前の状態。longとdoubleは2要素で表す */
interface State {
  stack: Source[];
  /** ここまでに書き込まれたローカル変数。引数がもとのままかを調べるのに使う */
  written: ReadonlySet<number>;
}

/** これより深い式は省く */
const MAX_DEPTH = 5;

const sizeOf = (descriptor: string) => (descriptor === "V" ? 0 : descriptor === "J" || descriptor === "D" ? 2 : 1);
/** int、long、float、double、参照の順 */
const KIND_SIZES = [1, 2, 1, 2, 1];
/** ialoadからsaload、iastoreからsastoreまでと同じ順 */
const ELEMENT_SIZES = [1, 2, 1, 2, 1, 1, 1, 1];
const ELEMENT_NAMES = ["int", "long", "float", "double", "object", "byte/boolean", "char", "short"];
/** i2lからi2sまでの、元の大きさと先の大きさ */
const CONVERSION_SIZES = ["12", "11", "12", "21", "21", "22", "11", "12", "12", "21", "22", "21", "11", "11", "11"];

const between = (value: number, from: number, to: number) => value >= from && value <= to;
const shorten = (name: string) =>
  name === "java.lang.Object" ? "Object" : name === "java.lang.String" ? "String" : name;
const externalName = (name: string) => shorten(name.replaceAll("/", "."));

const PRIMITIVES: Record<string, string> = {
  B: "byte", C: "char", D: "double", F: "float", I: "int", J: "long", S: "short", Z: "boolean",
};
function typeName(descriptor: string): string {
  if (descriptor.startsWith("[")) return `${typeName(descriptor.slice(1))}[]`;
  return PRIMITIVES[descriptor] ?? externalName(descriptor.slice(1, -1));
}

/** nullを調べる命令でなければundefinedを返す */
export function describeNull(file: ClassFile, method: Method, at: number): string | undefined {
  return new Analysis(file, method).describe(at);
}

class Analysis {
  readonly #file: ClassFile;
  readonly #method: Method;
  readonly #instructions: Map<number, Instruction>;
  readonly #states = new Map<number, State>();

  constructor(file: ClassFile, method: Method) {
    this.#file = file;
    this.#method = method;
    this.#instructions = new Map(decode(method.code!.bytes).map((i) => [i.at, i]));
    this.#run();
  }

  describe(at: number): string | undefined {
    const instruction = this.#instructions.get(at)!;
    const failed = this.#failedAction(instruction);
    if (!failed) return undefined;
    const source = this.#sourceAt(at, failed.depth);
    const isCall = source !== undefined && between(this.#instructions.get(source)!.opcode, 0xb6, 0xb9);
    const description = this.#describeSource(source, MAX_DEPTH);
    if (description === undefined) return failed.action;
    return `${failed.action} because ${isCall ? "the return value of " : ""}"${description}" is null`;
  }

  /** 失敗した操作の説明と、nullだった値のスタックの上からの位置 */
  #failedAction({ opcode, operand }: Instruction): { action: string; depth: number } | undefined {
    const member = () => this.#file.constants.member(operand);
    if (between(opcode, 0x2e, 0x35)) return { action: `Cannot load from ${ELEMENT_NAMES[opcode - 0x2e]} array`, depth: 1 };
    if (between(opcode, 0x4f, 0x56)) {
      return { action: `Cannot store to ${ELEMENT_NAMES[opcode - 0x4f]} array`, depth: 1 + ELEMENT_SIZES[opcode - 0x4f]! };
    }
    switch (opcode) {
      case 0xb4: return { action: `Cannot read field "${member().name}"`, depth: 0 };
      case 0xb5: return { action: `Cannot assign field "${member().name}"`, depth: sizeOf(member().descriptor) };
      case 0xb6: case 0xb7: case 0xb9:
        // コンストラクタの相手は、nullにならない
        if (member().name === "<init>") return undefined;
        return { action: `Cannot invoke "${this.#describeMethod(operand)}"`, depth: this.#argumentsSize(operand) };
      case 0xbe: return { action: "Cannot read the array length", depth: 0 };
      case 0xbf: return { action: "Cannot throw exception", depth: 0 };
      case 0xc2: return { action: "Cannot enter synchronized block", depth: 0 };
      case 0xc3: return { action: "Cannot exit synchronized block", depth: 0 };
    }
    return undefined;
  }

  #sourceAt(at: number, depth: number): Source {
    const stack = this.#states.get(at)?.stack;
    return stack?.[stack.length - 1 - depth];
  }

  #describeMethod(index: number): string {
    const { className, name, descriptor } = this.#file.constants.member(index);
    const owner = className.startsWith("[") ? typeName(className) : externalName(className);
    return `${owner}.${name}(${parseDescriptor(descriptor).params.map(typeName).join(", ")})`;
  }

  #argumentsSize(index: number): number {
    const { params } = parseDescriptor(this.#file.constants.member(index).descriptor);
    return params.reduce((sum, param) => sum + sizeOf(param), 0);
  }

  /** 値を作った式を、ソースコードに近い形で書く */
  #describeSource(source: Source, depth: number): string | undefined {
    if (source === undefined || depth === 0) return undefined;
    const { opcode, operand } = this.#instructions.get(source)!;
    const operandAt = (position: number) => this.#describeSource(this.#sourceAt(source, position), depth - 1);
    if (opcode === 0x01) return "null";
    if (between(opcode, 0x02, 0x08)) return String(opcode - 0x03);
    if (opcode === 0x10 || opcode === 0x11) return String(operand);
    if (opcode === 0x15 || opcode === 0x19) return this.#describeLocal(source, operand);
    if (between(opcode, 0x1a, 0x1d)) return this.#describeLocal(source, opcode - 0x1a);
    if (between(opcode, 0x2a, 0x2d)) return this.#describeLocal(source, opcode - 0x2a);
    if (between(opcode, 0x2e, 0x35)) return `${operandAt(1) ?? "<array>"}[${operandAt(0) ?? "..."}]`;
    if (between(opcode, 0xb6, 0xb9)) return this.#describeMethod(operand);
    if (opcode !== 0xb2 && opcode !== 0xb4) return undefined;
    const { className, name } = this.#file.constants.member(operand);
    const holder = opcode === 0xb2 ? externalName(className) : operandAt(0);
    return holder === undefined ? name : `${holder}.${name}`;
  }

  #describeLocal(at: number, slot: number): string {
    const { variables } = this.#method.code!;
    const variable = variables.find((v) => v.slot === slot && v.start <= at && at < v.end);
    if (variable) return variable.name;
    if (!this.#states.get(at)!.written.has(slot)) {
      let next = 0;
      if (!(this.#method.flags & ACC_STATIC) && next++ === slot) return "this";
      for (const [i, param] of parseDescriptor(this.#method.descriptor).params.entries()) {
        if (next === slot) return `<parameter${i + 1}>`;
        next += sizeOf(param);
      }
    }
    return `<local${slot}>`;
  }

  /** 変わらなくなるまで、すべての命令の状態を求める */
  #run(): void {
    const { handlers } = this.#method.code!;
    const pending = [0];
    const flow = (to: number, state: State) => {
      const known = this.#states.get(to);
      const merged = known ? merge(known, state) : state;
      if (merged === known) return;
      this.#states.set(to, merged);
      pending.push(to);
    };
    this.#states.set(0, { stack: [], written: new Set() });
    for (let at; (at = pending.pop()) !== undefined; ) {
      const instruction = this.#instructions.get(at)!;
      const before = this.#states.get(at)!;
      for (const { start, end, handler } of handlers) {
        if (start <= at && at < end) flow(handler, { stack: [undefined], written: before.written });
      }
      const after = this.#apply(instruction, before);
      const { opcode } = instruction;
      for (const target of instruction.targets) flow(target, after);
      const ends = opcode === 0xa7 || opcode === 0xc8 || between(opcode, 0xaa, 0xb1) || opcode === 0xbf;
      if (!ends) flow(instruction.next, after);
    }
  }

  #apply(instruction: Instruction, { stack, written }: State): State {
    const { opcode, operand, at } = instruction;
    if (between(opcode, 0x59, 0x5f)) return { stack: shuffle(opcode, stack), written };
    const [pops, pushes] = this.#effect(instruction);
    const slot = writtenSlot(opcode, operand);
    return {
      stack: [...stack.slice(0, stack.length - pops), ...Array.from({ length: pushes }, () => at)],
      written: slot === undefined || written.has(slot) ? written : new Set([...written, slot]),
    };
  }

  /** スタックから取る数と積む数 */
  #effect({ opcode, operand, increment }: Instruction): [number, number] {
    const size = (from: number) => KIND_SIZES[opcode - from]!;
    const grouped = (from: number) => KIND_SIZES[(opcode - from) >> 2]!;
    const arithmetic = [1, 2, 1, 2][opcode & 3]!;
    if (opcode <= 0x14) return [0, opcode === 0x09 || opcode === 0x0a || opcode === 0x0e || opcode === 0x0f || opcode === 0x14 ? 2 : Math.min(opcode, 1)];
    if (opcode <= 0x19) return [0, size(0x15)];
    if (opcode <= 0x2d) return [0, grouped(0x1a)];
    if (opcode <= 0x35) return [2, ELEMENT_SIZES[opcode - 0x2e]!];
    if (opcode <= 0x3a) return [size(0x36), 0];
    if (opcode <= 0x4e) return [grouped(0x3b), 0];
    if (opcode <= 0x56) return [2 + ELEMENT_SIZES[opcode - 0x4f]!, 0];
    if (opcode <= 0x58) return [opcode - 0x56, 0];
    if (opcode <= 0x73) return [2 * arithmetic, arithmetic];
    if (opcode <= 0x77) return [arithmetic, arithmetic];
    if (opcode <= 0x7d) return opcode & 1 ? [3, 2] : [2, 1];
    if (opcode <= 0x83) return opcode & 1 ? [4, 2] : [2, 1];
    if (opcode === 0x84) return [0, 0];
    if (opcode <= 0x93) {
      const [from, to] = CONVERSION_SIZES[opcode - 0x85]!;
      return [Number(from), Number(to)];
    }
    if (opcode <= 0x98) return opcode === 0x95 || opcode === 0x96 ? [2, 1] : [4, 1];
    if (opcode <= 0x9e) return [1, 0];
    if (opcode <= 0xa6) return [2, 0];
    if (opcode === 0xaa || opcode === 0xab) return [1, 0];
    if (opcode <= 0xb1) return [0, 0];
    if (opcode <= 0xb5) {
      const field = sizeOf(this.#file.constants.member(operand).descriptor);
      const object = opcode >= 0xb4 ? 1 : 0;
      return opcode & 1 ? [object + field, 0] : [object, field];
    }
    if (opcode <= 0xba) {
      const descriptor = this.#descriptorOf(operand);
      const { params, result } = parseDescriptor(descriptor);
      const receiver = opcode === 0xb8 || opcode === 0xba ? 0 : 1;
      return [params.reduce((sum, param) => sum + sizeOf(param), receiver), sizeOf(result)];
    }
    if (opcode === 0xbb) return [0, 1];
    // checkcastは値を変えないので、値を積んだ命令もそのままにする
    if (opcode === 0xc0) return [0, 0];
    if (opcode <= 0xbe || opcode === 0xc1) return [1, 1];
    if (opcode === 0xc5) return [increment, 1];
    return opcode === 0xc8 ? [0, 0] : [1, 0];
  }

  #descriptorOf(index: number): string {
    const entry = this.#file.constants.get(index);
    if (entry.tag !== "invokeDynamic") return this.#file.constants.member(index).descriptor;
    const nameAndType = this.#file.constants.get(entry.nameAndTypeIndex);
    if (nameAndType.tag !== "nameAndType") throw new Error("invokedynamicの型がない");
    return this.#file.constants.utf8(nameAndType.descriptorIndex);
  }
}

/** 書き込むローカル変数の番号。本物と同じように、iincは引数を書き換えても数えない */
function writtenSlot(opcode: number, operand: number): number | undefined {
  if (between(opcode, 0x36, 0x3a)) return operand;
  return between(opcode, 0x3b, 0x4e) ? (opcode - 0x3b) & 3 : undefined;
}

/** dupからswapまで */
function shuffle(opcode: number, stack: Source[]): Source[] {
  if (opcode === 0x5f) return [...stack.slice(0, -2), stack.at(-1), stack.at(-2)];
  const copied = opcode <= 0x5b ? 1 : 2;
  const under = (opcode - 0x59) % 3;
  const top = stack.slice(stack.length - copied);
  const cut = stack.length - copied - under;
  return [...stack.slice(0, cut), ...top, ...stack.slice(cut)];
}

/** 変わらなければ、aをそのまま返す */
function merge(a: State, b: State): State {
  const stack = a.stack.map((source, i) => (source === b.stack[i] ? source : undefined));
  const added = [...b.written].filter((slot) => !a.written.has(slot));
  if (added.length === 0 && stack.every((source, i) => source === a.stack[i])) return a;
  return { stack, written: added.length === 0 ? a.written : new Set([...a.written, ...added]) };
}
