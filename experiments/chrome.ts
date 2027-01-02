// ChromeのWeb Workerで実験を1つ動かす。
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import type { Result } from "./experiment.ts";

const root = new URL("../", import.meta.url);

/** リポジトリの.tsを、型を取り除いてJavaScriptとして返す */
function serve() {
  return createServer((request, response) => {
    // タイマーの分解能を上げるため、cross-origin isolatedにする
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    const path = new URL(request.url!, "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("Content-Type", "text/html");
      response.end("<!doctype html>");
    } else if (/^\/(?:src|experiments)\/[\w/-]+\.ts$/.test(path)) {
      response.setHeader("Content-Type", "text/javascript");
      response.end(stripTypeScriptTypes(readFileSync(new URL(`.${path}`, root), "utf8")));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
}

export async function runInChrome(name: string, params: object): Promise<{ result: Result; engine: string }> {
  const server = serve();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--js-flags=--expose-gc"] });
  try {
    const devtools = await browser.newBrowserCDPSession();
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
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
