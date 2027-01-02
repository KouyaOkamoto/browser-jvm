// ChromeのWeb Workerで実験を1つ動かす。
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { serve } from "../tools/serve.ts";
import type { Result } from "./experiment.ts";

export async function runInChrome(name: string, params: object): Promise<{ result: Result; engine: string }> {
  const { server, url } = await serve();
  const browser = await chromium.launch({ args: ["--js-flags=--expose-gc"] });
  try {
    const devtools = await browser.newBrowserCDPSession();
    const page = await browser.newPage();
    await page.goto(url);
    await page.exposeFunction("rendererMemory", async () => {
      const { processInfo } = await devtools.send("SystemInfo.getProcessInfo");
      const sizes = processInfo
        .filter((process) => process.type === "renderer")
        .map(({ id }) => Number(/^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${id}/status`, "utf8"))![1]) * 1024);
      return Math.max(...sizes);
    });
    const result = await page.evaluate(
      ([name, params]) =>
        new Promise<Result>((resolve, reject) => {
          const worker = new Worker("/experiments/worker-browser.ts", { type: "module" });
          worker.onerror = (event) => reject(new Error(`Workerのエラー: ${event.message}`));
          worker.onmessage = async ({ data }) => {
            if (data.type === "ready") worker.postMessage({ name, params });
            else if (data.type === "memory") worker.postMessage(await (globalThis as any).rendererMemory());
            else if (data.type === "result") resolve(data.result);
            else reject(new Error(data.error));
          };
        }),
      [name, params] as const,
    );
    return { result, engine: `Chrome ${browser.version()}` };
  } finally {
    await browser.close();
    server.close();
  }
}
