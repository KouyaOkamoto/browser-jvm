// ChromeのWeb Workerの入口。classファイルを受け取り、結果を返す。
import type { FileContent } from "../../src/jvm/files.ts";
import type { JdkImage } from "../../src/jvm/memory.ts";
import { executeAll } from "./execute.ts";

/** クラスやファイルを読む処理は途中で待てないので、同期で読む */
function fetchNow(url: string): Uint8Array | undefined {
  const request = new XMLHttpRequest();
  request.open("GET", url, false);
  request.responseType = "arraybuffer";
  request.send();
  return request.status === 200 ? new Uint8Array(request.response) : undefined;
}
const readModuleClass = (module: string, name: string) => fetchNow(`/jdk/${module}/${name}.class`);

/** 中身は、使うときに読む */
function jdkFiles(): Record<string, FileContent> {
  const list: [string, number][] = JSON.parse(new TextDecoder().decode(fetchNow("/jdk-files")));
  return Object.fromEntries(
    list.map(([path, size]) => [path, { size, read: (offset, length) => fetchNow(`/jdk-files/${path}`)!.slice(offset, offset + length) }]),
  );
}

function readImage(range: string): XMLHttpRequest {
  const request = new XMLHttpRequest();
  request.open("GET", "/jdk-image", false);
  request.responseType = "arraybuffer";
  request.setRequestHeader("Range", range);
  request.send();
  if (request.status !== 206) throw new Error(`JDKのイメージを読めない: ${request.status}`);
  return request;
}
const openImage = (): JdkImage => ({
  size: Number(readImage("bytes=0-0").getResponseHeader("Content-Range")!.split("/")[1]),
  read: (offset, length) => new Uint8Array(readImage(`bytes=${offset}-${offset + length - 1}`).response),
});

addEventListener("message", async ({ data }) => postMessage(await executeAll(data.names, data.classes, readModuleClass, openImage(), jdkFiles())));
