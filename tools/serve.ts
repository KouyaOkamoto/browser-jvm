// リポジトリの.tsを、型を取り除いてJavaScriptとしてブラウザに渡すサーバ。
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { javaBase } from "./java-base.ts";

const root = new URL("../", import.meta.url);

export async function serve(): Promise<{ server: Server; url: string }> {
  const server = createServer((request, response) => {
    // タイマーの分解能を上げるため、cross-origin isolatedにする
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    const path = new URL(request.url!, "http://localhost").pathname;
    if (path === "/") {
      response.setHeader("Content-Type", "text/html");
      response.end("<!doctype html>");
    } else if (/^\/java\.base\/[\w$/]+\.class$/.test(path)) {
      const file = join(javaBase(), path.slice("/java.base/".length));
      response.statusCode = existsSync(file) ? 200 : 404;
      response.end(response.statusCode === 200 ? readFileSync(file) : undefined);
    } else if (/^\/(?:src|experiments|tools|test)\/[\w/-]+\.ts$/.test(path)) {
      response.setHeader("Content-Type", "text/javascript");
      response.end(stripTypeScriptTypes(readFileSync(new URL(`.${path}`, root), "utf8")));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}
