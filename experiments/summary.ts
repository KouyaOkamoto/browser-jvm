// 生の結果から、設定ごとの中央値と最小、最大をMarkdownの表にする。
// 使い方: node experiments/summary.ts <a|b|c|d>
import { existsSync, readFileSync } from "node:fs";

const name = process.argv[2];
for (const environment of ["node", "chrome"]) {
  const file = new URL(`results/${name}-${environment}.json`, import.meta.url);
  if (!existsSync(file)) continue;
  const { runs } = JSON.parse(readFileSync(file, "utf8"));
  const groups = new Map<string, Record<string, number[]>>();
  for (const { params, result } of runs) {
    const values = groups.getOrInsertComputed(JSON.stringify(params), () => ({}));
    for (const [key, value] of Object.entries(result.measurements)) {
      if (typeof value === "number") (values[key] ??= []).push(value);
    }
  }
  const keys = [...new Set([...groups.values()].flatMap((values) => Object.keys(values)))];
  console.log(`\n${runs[0].result.engine}\n\n| 設定 | ${keys.join(" | ")} |\n|${" --- |".repeat(keys.length + 1)}`);
  for (const [params, values] of groups) {
    const cells = keys.map((key) => {
      const sorted = (values[key] ?? []).toSorted((a, b) => a - b);
      if (sorted.length === 0) return "—";
      const [median, min, max] = [sorted[sorted.length >> 1]!, sorted[0]!, sorted.at(-1)!].map((v) =>
        v.toLocaleString("en", { maximumSignificantDigits: 4 }),
      );
      return `${median} (${min}〜${max})`;
    });
    console.log(`| \`${params}\` | ${cells.join(" | ")} |`);
  }
}
