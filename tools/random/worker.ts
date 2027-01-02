// ChromeのWeb Workerの入口。classファイルを受け取り、結果を返す。
import { executeAll } from "./execute.ts";

addEventListener("message", async ({ data }) => postMessage(await executeAll(data.names, data.classes)));
