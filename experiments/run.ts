// 実験を動かし、生の結果を experiments/results/ に残す。
// 使い方: npm run experiment -- <a|b|c|d> [node|chrome]
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { promisify } from "node:util";
import { runInChrome } from "./chrome.ts";
import type { Result } from "./experiment.ts";

export type Environment = "node" | "chrome";
export type EngineResult = Result & { engine: string };

/** 毎回新しいプロセスで動かすので、前の実験の影響を受けない */
export async function runExperiment(name: string, environment: Environment, params: object): Promise<EngineResult> {
  if (environment === "chrome") {
    const { result, engine } = await runInChrome(name, params);
    return { engine, ...result };
  }
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--expose-gc", new URL("worker-node.ts", import.meta.url).pathname, name, JSON.stringify(params)],
    { maxBuffer: 1 << 28 },
  );
  return { engine: `Node ${process.versions.node} (V8 ${process.versions.v8})`, ...JSON.parse(stdout) };
}

export const machine = () => ({
  cpu: cpus()[0]?.model,
  cores: cpus().length,
  memoryGiB: Math.round(totalmem() / 2 ** 30),
});

if (import.meta.main) {
  const [name, only] = process.argv.slice(2);
  if (!/^[a-d]$/.test(name ?? "") || (only && only !== "node" && only !== "chrome")) {
    console.error("使い方: npm run experiment -- <a|b|c|d> [node|chrome]");
    process.exit(2);
  }
  const { default: plan } = await import(`./${name}/plan.ts`);
  let failed = 0;
  for (const environment of only ? [only as Environment] : (["node", "chrome"] as const)) {
    const startedAt = new Date().toISOString();
    const runs: { params: object; result: EngineResult }[] = [];
    for (const params of plan as object[]) {
      const result = await runExperiment(name!, environment, params);
      runs.push({ params, result });
      console.log(`実験${name!.toUpperCase()} ${result.engine} ${JSON.stringify(params)}`);
      for (const check of result.checks) {
        if (!check.pass) failed++;
        console.log(`  ${check.pass ? "合格" : "不合格"}: ${check.name}${check.detail ? ` (${check.detail})` : ""}`);
      }
      console.log(`  ${JSON.stringify(result.measurements)}`);
    }
    const directory = new URL("results/", import.meta.url);
    mkdirSync(directory, { recursive: true });
    const report = { experiment: name, startedAt, machine: machine(), runs };
    writeFileSync(new URL(`${name}-${environment}.json`, directory), JSON.stringify(report, null, 2) + "\n");
  }
  process.exitCode = failed > 0 ? 1 : 0;
}
