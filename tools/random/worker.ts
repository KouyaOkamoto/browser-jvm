// ChromeのWeb Workerの入口。classファイルを受け取り、結果を返す。
import { executeAll } from "./execute.ts";

/** クラスを探す処理は途中で待てないので、同期で読む */
function readBaseClass(name: string): Uint8Array | undefined {
  const request = new XMLHttpRequest();
  request.open("GET", `/java.base/${name}.class`, false);
  request.responseType = "arraybuffer";
  request.send();
  return request.status === 200 ? new Uint8Array(request.response) : undefined;
}

addEventListener("message", async ({ data }) => postMessage(await executeAll(data.names, data.classes, readBaseClass)));
