// 計算プログラムをランダムに作る。同じ種からは必ず同じプログラムができる。
// 作るプログラムは必ず終わる。標準ライブラリは、例外のクラスだけを使う。

type Type = "int" | "long" | "float" | "double" | "byte" | "short" | "char" | "boolean";

const NUMERIC: readonly Type[] = ["int", "long", "float", "double", "byte", "short", "char"];
const WIDE: readonly Type[] = ["int", "long", "float", "double"];

const BOUNDARY: Record<"int" | "long" | "float" | "double", readonly string[]> = {
  int: ["0", "1", "-1", "2", "7", "31", "32", "255", "-128", "32768", "65535", "2147483647", "-2147483648"],
  long: ["0L", "1L", "-1L", "3L", "63L", "64L", "4294967296L", "-2147483649L", "9223372036854775807L", "-9223372036854775808L"],
  float: ["0f", "-0f", "1f", "-1.5f", "0.1f", "16777217f", "2.1474836E9f", "-9.3E18f", "1e-45f", "3.4028235e38f", "(1f / 0f)", "(-1f / 0f)", "(0f / 0f)"],
  double: ["0.0", "-0.0", "1.0", "-2.5", "0.1", "2147483648.5", "9.3e18", "-1e300", "4.9e-324", "1.7976931348623157e308", "(1.0 / 0.0)", "(-1.0 / 0.0)", "(0.0 / 0.0)"],
};

/** throwとcatchに使う例外。RuntimeExceptionは、ほかのすべての親 */
const EXCEPTIONS = ["ArithmeticException", "IllegalStateException", "RuntimeException"] as const;

/** 32ビットの状態を持つ乱数 (mulberry32) */
function random(seed: number): () => number {
  let state = Math.imul(seed, 0x9e3779b1) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

interface Variable {
  name: string;
  type: Type;
  /** ループの回数を数える変数など、書き換えると終わらなくなる変数 */
  fixed?: boolean;
}

interface MethodInfo {
  name: string;
  result: Type;
  params: Type[];
  /** 1回の呼び出しで実行する文のおおよその数 */
  cost: number;
}

/** プログラム全体で実行する文の数の目安 */
const MAX_COST = 20_000;
/** 1つのメソッドの文がこれより多くなったら、入れ子の文は増やさない。メソッドは64KBまでしか書けない */
const MAX_STATEMENTS = 60;

class Generator {
  readonly #next: () => number;
  readonly #methods: MethodInfo[] = [];
  #variables: Variable[] = [];
  #names = 0;
  /** 今いるループの、continueやbreakができるラベル */
  #labels: string[] = [];
  /** 今いる場所が、メソッド1回の呼び出しで実行される回数 */
  #repeats = 1;
  #cost = 0;
  #statementCount = 0;
  #result: Type = "int";
  #mayDivideByZero = false;
  /** 今いる場所を囲む、finallyのあるtryの数 */
  #finallyDepth = 0;

  constructor(seed: number) {
    this.#next = random(seed);
  }

  #int(limit: number): number {
    return Math.floor(this.#next() * limit);
  }
  #chance(probability: number): boolean {
    return this.#next() < probability;
  }
  #pick<T>(items: readonly T[]): T {
    return items[this.#int(items.length)]!;
  }
  #name(prefix: string): string {
    return `${prefix}${this.#names++}`;
  }

  program(className: string): string {
    // mainは最初に再帰を呼ぶ。そこで例外が起きるとプログラム全体が何も確かめずに終わるので、ゼロ除算は後のメソッドだけで起こす
    const methods = [this.#recursion()];
    this.#mayDivideByZero = true;
    for (let n = 2 + this.#int(4); n > 0; n--) methods.push(this.#method());
    return `public class ${className} {\n${methods.join("\n")}\n${this.#main()}}\n`;
  }

  #main(): string {
    let body = "";
    for (const method of this.#methods) {
      for (let n = 0; n < 3; n++) {
        const args = method.params.map((type) => this.#literal(type));
        // 再帰の深さは、最初の引数で決まる
        if (method.name === "recursive") args[0] = String(this.#int(12));
        body += `        ${this.#print(`${method.name}(${args.join(", ")})`, method.result)}\n`;
      }
    }
    return `    public static void main(String[] args) {\n${body}    }\n`;
  }

  #print(expression: string, type: Type): string {
    const value = type === "boolean" ? `(${expression}) ? 1 : 0` : expression;
    return `TestOutput.print(${value});`;
  }

  /** 自分を1回か2回呼ぶメソッド。最初の引数が減っていき、必ず終わる */
  #recursion(): string {
    const result = this.#pick(WIDE);
    const type = this.#pick(NUMERIC);
    this.#begin(result, [{ name: "n", type: "int", fixed: true }, { name: "x", type }]);
    const call = () => `recursive(n - ${1 + this.#int(2)}, ${this.#expression(type, 2)})`;
    const base = this.#expression(result, 2);
    const second = this.#chance(0.5) ? ` ${this.#pick(["+", "-", "*"])} ${call()}` : "";
    const source =
      `    static ${result} recursive(int n, ${type} x) {\n        if (n <= 0) return ${base};\n` +
      `        return (${result}) (${call()}${second} + ${this.#expression(result, 1)});\n    }\n`;
    // 深さ11で2回ずつ呼ぶときの回数
    this.#methods.push({ name: "recursive", result, params: ["int", type], cost: MAX_COST });
    return source;
  }

  #begin(result: Type, variables: Variable[]): void {
    this.#variables = variables;
    this.#labels = [];
    this.#repeats = 1;
    this.#cost = 0;
    this.#statementCount = 0;
    this.#result = result;
  }

  #method(): string {
    const name = this.#name("m");
    const result = this.#pick([...WIDE, ...NUMERIC, "boolean"] as const);
    const params = Array.from({ length: this.#int(5) }, () => ({
      name: this.#name("p"),
      type: this.#pick([...NUMERIC, "boolean"] as const),
    }));
    this.#begin(result, [...params]);
    let body = "";
    for (const type of WIDE) body += this.#declare(type, 2);
    body += this.#statements(3 + this.#int(5), 2);
    for (const variable of this.#variables) body += `        ${this.#print(variable.name, variable.type)}\n`;
    body += `        return ${this.#expression(result, 3)};\n`;
    this.#methods.push({ name, result, params: params.map((p) => p.type), cost: this.#cost });
    return `    static ${result} ${name}(${params.map((p) => `${p.type} ${p.name}`).join(", ")}) {\n${body}    }\n`;
  }

  #declare(type: Type, indent: number): string {
    const value = this.#expression(type, 2);
    const name = this.#name("v");
    this.#variables.push({ name, type });
    return `${"    ".repeat(indent)}${type} ${name} = ${value};\n`;
  }

  /** ブロックの中で宣言した変数は、外から見えないようにする */
  #statements(count: number, indent: number): string {
    let out = "";
    for (; count > 0; count--) out += this.#statement(indent);
    return out;
  }
  #scope(count: number, indent: number): string {
    const outer = this.#variables.length;
    const out = this.#statements(count, indent);
    this.#variables.length = outer;
    return out;
  }

  #assignable(): Variable {
    return this.#pick(this.#variables.filter((v) => !v.fixed));
  }

  #statement(indent: number): string {
    this.#cost += this.#repeats;
    this.#statementCount++;
    const pad = "    ".repeat(indent);
    const nested = indent < 6 && this.#statementCount < MAX_STATEMENTS;
    const kind = this.#int(nested ? 16 : 5);
    switch (kind) {
      case 0: case 1: case 2: {
        const { name, type } = this.#assignable();
        return `${pad}${name} = ${this.#expression(type, 4)};\n`;
      }
      case 3:
        return `${pad}${this.#compoundAssignment()};\n`;
      case 4:
        // 途中で抜ける文は、後ろの文が届かなくならないようにifの中に置く
        return `${pad}if (${this.#expression("boolean", 2)}) ${this.#jump()}\n`;
      case 5: case 6: {
        const then = this.#scope(1 + this.#int(3), indent + 1);
        const otherwise = this.#chance(0.5) ? ` else {\n${this.#scope(1 + this.#int(2), indent + 1)}${pad}}` : "";
        return `${pad}if (${this.#expression("boolean", 3)}) {\n${then}${pad}}${otherwise}\n`;
      }
      case 7: case 8: case 9:
        return this.#repeats > 200 ? "" : this.#loop(indent);
      case 10: case 11:
        return this.#switch(indent);
      case 12:
        return this.#declare(this.#pick([...NUMERIC, "boolean"] as const), indent);
      case 13: case 14:
        return this.#try(indent);
      default: {
        // オペランドスタックに値を残したまま分岐するswitch式
        const type = this.#pick(WIDE);
        const target = this.#variables.find((v) => !v.fixed && v.type === type);
        if (!target) return "";
        const cases = this.#keys().slice(0, 4).map((key) => `case ${key} -> ${this.#expression(type, 2)}; `);
        return `${pad}${target.name} = (${type}) (${this.#expression(type, 2)} + switch (${this.#expression("int", 2)}) { ${cases.join("")}default -> ${this.#expression(type, 2)}; });\n`;
      }
    }
  }

  #try(indent: number): string {
    const pad = "    ".repeat(indent);
    const block = (statements: string) => `{\n${statements}${pad}}`;
    // finallyの中身は抜け道ごとに複製されるので、深く入れ子にするとクラスが大きくなりすぎる
    const hasFinally = this.#finallyDepth === 0 && this.#chance(0.5);
    if (hasFinally) this.#finallyDepth++;
    const caught = EXCEPTIONS.filter(() => this.#chance(0.5));
    if (caught.length === 0 && !hasFinally) caught.push(this.#pick(EXCEPTIONS));
    // 捕まらない例外が多いと、ほとんどのプログラムが途中で終わってしまう
    const thrown = this.#pick(caught.length > 0 && this.#chance(0.95) ? caught : EXCEPTIONS);
    const raise = `${pad}    if (${this.#expression("boolean", 2)}) throw new ${thrown}(${this.#chance(0.5) ? '"thrown"' : ""});\n`;
    let out = `${pad}try ${block(this.#scope(1 + this.#int(2), indent + 1) + raise + this.#scope(this.#int(3), indent + 1))}`;
    for (const type of caught) {
      const name = this.#name("e");
      const message = `${pad}    TestOutput.print(${name}.getMessage());\n`;
      out += ` catch (${type} ${name}) ${block(message + this.#scope(this.#int(3), indent + 1))}`;
    }
    // returnやbreakで抜けるときも、finallyは必ず通る
    if (hasFinally) out += ` finally ${block(this.#scope(1 + this.#int(2), indent + 1))}`;
    if (hasFinally) this.#finallyDepth--;
    return `${out}\n`;
  }

  #jump(): string {
    if (this.#labels.length === 0 || this.#chance(0.15)) return `return ${this.#expression(this.#result, 2)};`;
    return `${this.#pick(["break", "continue"])} ${this.#pick(this.#labels)};`;
  }

  #loop(indent: number): string {
    const pad = "    ".repeat(indent);
    const label = this.#name("loop");
    const counter = this.#name("i");
    const count = 1 + this.#int(8);
    const outerVariables = this.#variables.length;
    const kind = this.#int(3);
    // whileとdoでは、continueでも必ず減るように、条件の中で数える
    const condition = `${counter}-- > 0${this.#chance(0.3) ? ` && ${this.#expression("boolean", 2)}` : ""}`;
    this.#variables.push({ name: counter, type: "int", fixed: true });
    this.#labels.push(label);
    this.#repeats *= count + 1;
    const body = this.#scope(1 + this.#int(4), indent + 1);
    this.#repeats /= count + 1;
    this.#labels.pop();
    this.#variables.length = outerVariables;
    if (kind === 0) return `${pad}${label}:\n${pad}for (int ${counter} = 0; ${counter} < ${count}; ${counter}++) {\n${body}${pad}}\n`;
    const start = `${pad}int ${counter} = ${count};\n${pad}${label}:\n`;
    if (kind === 1) return `${start}${pad}while (${condition}) {\n${body}${pad}}\n`;
    return `${start}${pad}do {\n${body}${pad}} while (${condition});\n`;
  }

  #keys(): number[] {
    const start = this.#int(7) - 3;
    const keys = this.#chance(0.5)
      ? Array.from({ length: 2 + this.#int(6) }, (_, i) => start + i)
      : [-2147483648, -1000, -1, 0, 3, 100, 65536, 2147483647].filter(() => this.#chance(0.5));
    return keys.length > 0 ? keys : [0];
  }

  #switch(indent: number): string {
    const pad = "    ".repeat(indent);
    let out = `${pad}switch (${this.#chance(0.7) ? `(${this.#expression("int", 2)}) % 9` : this.#expression("int", 3)}) {\n`;
    const cases = this.#keys().map((key) => `case ${key}`);
    if (this.#chance(0.7)) cases.splice(this.#int(cases.length + 1), 0, "default");
    for (const label of cases) {
      // breakがなければ、次のcaseへ続く
      const end = this.#chance(0.6) ? `${pad}        break;\n` : "";
      out += `${pad}    ${label}: {\n${this.#scope(this.#int(3), indent + 2)}${end}${pad}    }\n`;
    }
    return `${out}${pad}}\n`;
  }

  #compoundAssignment(): string {
    const { name, type } = this.#assignable();
    if (type === "boolean") return `${name} ${this.#pick(["&=", "|=", "^="])} ${this.#expression("boolean", 2)}`;
    if (this.#chance(0.3)) return this.#pick([`${name}++`, `${name}--`, `++${name}`, `--${name}`]);
    const integral = type !== "float" && type !== "double";
    if (integral && this.#chance(0.5)) {
      const operator = this.#pick(["&=", "|=", "^=", "<<=", ">>=", ">>>="]);
      return `${name} ${operator} ${this.#expression(this.#pick(["int", "long"] as const), 2)}`;
    }
    // 右辺の型が違うと、演算の後に左辺の型へ切り詰められる
    return `${name} ${this.#pick(["+=", "-=", "*="])} ${this.#expression(this.#pick(WIDE), 2)}`;
  }

  #literal(type: Type): string {
    switch (type) {
      case "boolean": return this.#pick(["true", "false"]);
      case "byte": case "short": case "char": return `(${type}) ${this.#literal("int")}`;
      default: {
        if (this.#chance(0.6)) return this.#parenthesize(this.#pick(BOUNDARY[type]));
        const bits = this.#int(2 ** 32) - 2 ** 31;
        if (type === "int") return this.#parenthesize(String(bits >> this.#int(32)));
        if (type === "long") {
          return this.#parenthesize(`${((BigInt(bits) << 32n) ^ BigInt(this.#int(2 ** 32))) >> BigInt(this.#int(64))}L`);
        }
        const value = (this.#next() - 0.5) * 10 ** (this.#int(40) - 15);
        return this.#parenthesize(type === "float" ? `${value}f` : `${value}d`);
      }
    }
  }
  #parenthesize(literal: string): string {
    return literal.startsWith("-") ? `(${literal})` : literal;
  }

  #expression(type: Type, depth: number): string {
    if (depth <= 0 || this.#chance(0.12)) return this.#leaf(type);
    const next = () => this.#expression(type, depth - 1);
    if (type === "byte" || type === "short" || type === "char") {
      return `(${type}) (${this.#expression(this.#pick(WIDE), depth - 1)})`;
    }
    if (type === "boolean") {
      switch (this.#int(6)) {
        case 0: return `(${next()} ${this.#pick(["&&", "||"])} ${next()})`;
        case 1: return `(${next()} ${this.#pick(["&", "|", "^", "==", "!="])} ${next()})`;
        case 2: return `!${next()}`;
        default: {
          const operand = this.#pick(WIDE);
          const sides = [this.#expression(operand, depth - 1), this.#chance(0.2) ? "0" : this.#expression(operand, depth - 1)];
          return `(${sides.join(` ${this.#pick(["<", "<=", ">", ">=", "==", "!="])} `)})`;
        }
      }
    }
    const integral = type === "int" || type === "long";
    switch (this.#int(integral ? 12 : 9)) {
      case 0: case 1: return `(${next()} ${this.#pick(["+", "-", "*"])} ${next()})`;
      case 2: {
        const operator = this.#pick(["/", "%"]);
        // たいていは0にならないようにし、ときどき本当にゼロ除算させる
        const divisor = integral && !(this.#mayDivideByZero && this.#chance(0.01)) ? `(${next()} | 1)` : next();
        return `(${next()} ${operator} ${divisor})`;
      }
      case 3: return `(${this.#pick(integral ? ["-", "~"] : ["-"])}${next()})`;
      case 4: return `(${type}) (${this.#expression(this.#pick(NUMERIC), depth - 1)})`;
      case 5: return `(${this.#expression("boolean", depth - 1)} ? ${next()} : ${next()})`;
      case 6: {
        // 式の途中で変数を書き換える。評価の順番が違えば結果が変わる
        const target = this.#variables.filter((v) => !v.fixed && v.type === type);
        if (target.length === 0) return next();
        const { name } = this.#pick(target);
        return this.#pick([`(${name} ${this.#pick(["=", "+=", "-="])} ${next()})`, `(${name}++)`, `(--${name})`]);
      }
      case 7: return this.#call(type, depth) ?? next();
      case 8: return `(${this.#expression(this.#pick(NUMERIC.filter((t) => canWiden(t, type))), depth - 1)} + ${next()})`;
      case 9: case 10: return `(${next()} ${this.#pick(["&", "|", "^"])} ${next()})`;
      default: return `(${next()} ${this.#pick(["<<", ">>", ">>>"])} ${this.#expression(this.#pick(["int", "long"] as const), depth - 1)})`;
    }
  }

  #call(type: Type, depth: number): string | undefined {
    const affordable = this.#methods.filter((m) => this.#cost + m.cost * this.#repeats < MAX_COST);
    if (affordable.length === 0) return undefined;
    const method = this.#pick(affordable);
    this.#cost += method.cost * this.#repeats;
    const call = `${method.name}(${method.params.map((param) => this.#expression(param, Math.min(depth - 1, 1))).join(", ")})`;
    return method.result === "boolean" ? `(${call} ? ${this.#leaf(type)} : ${this.#leaf(type)})` : `(${type}) ${call}`;
  }

  #leaf(type: Type): string {
    const same = this.#variables.filter((v) => v.type === type);
    if (same.length > 0 && this.#chance(0.7)) return this.#pick(same).name;
    const numeric = this.#variables.filter((v) => v.type !== "boolean");
    if (type !== "boolean" && numeric.length > 0 && this.#chance(0.3)) return `(${type}) ${this.#pick(numeric).name}`;
    return this.#literal(type);
  }
}

/** キャストなしでfromからtoへ変換できるか */
function canWiden(from: Type, to: Type): boolean {
  const order: readonly Type[] = ["int", "long", "float", "double"];
  return order.indexOf(from) <= order.indexOf(to);
}

export function generateProgram(seed: number, className: string): string {
  return new Generator(seed).program(className);
}
