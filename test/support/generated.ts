// 手で書くには長すぎるJavaのプログラムを作る。

const repeat = (count: number, text: (i: number) => string, separator = "\n") =>
  Array.from({ length: count }, (_, i) => text(i)).join(separator);

/** 変数の多いメソッドで終わらない再帰をする */
const wideOverflow = (name: string, type: string, count: number) => `public class ${name} {
  static ${type} deep(${type} x) {
    ${repeat(count, (i) => `${type} v${i} = x;`)}
    ${type} result = deep(x);
    ${repeat(count / 100, (i) => `result += ${repeat(100, (k) => `v${i * 100 + k}`, " + ")};`)}
    return result;
  }
  public static void main(String[] args) { TestOutput.print(deep(1)); }
}`;

/** 分岐がとても多いメソッド */
const manyBranches = (name: string) => `public class ${name} {
  static int count(int x) {
    int s = 0;
    ${repeat(6000, (i) => `if (x > ${i}) s++;`)}
    return s;
  }
  public static void main(String[] args) { TestOutput.print(count(1234)); TestOutput.print(count(9999)); }
}`;

/** フィールドを1つずつ足しながら、levels段まで継承する */
const deepInheritance = (name: string, levels: number) => `public class ${name} {
  static class C0 { int f0 = 1; }
  ${repeat(levels - 1, (i) => `static class C${i + 1} extends C${i} { int f${i + 1} = f${i} + 1; }`)}
  public static void main(String[] args) { TestOutput.print(new C${levels - 1}().f${levels - 1}); }
}`;
/** WasmGCの型の継承は63段まで。java.lang.Objectも1段に数える */
export const DEEP_INHERITANCE: Record<string, string> = {
  Inheritance62: deepInheritance("Inheritance62", 62),
  Inheritance63: deepInheritance("Inheritance63", 63),
};

/** クラス名からソースへの対応 */
export const WIDE_OVERFLOWS: Record<string, string> = Object.fromEntries(
  ["int", "long", "float", "double"].flatMap((type) =>
    [100, 300, 1000, 4000].map((count) => {
      const name = `Wide_${type}_${count}`;
      return [name, wideOverflow(name, type, count)];
    }),
  ),
);
export const MANY_BRANCHES: Record<string, string> = { ManyBranches: manyBranches("ManyBranches") };
