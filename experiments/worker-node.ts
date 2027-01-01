// Nodeの子プロセスとして起動し、その中のWorkerで実験を1つ動かして結果をJSONで出す。
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { load } from "./experiment.ts";

if (isMainThread) {
  const [name, params] = process.argv.slice(2);
  const worker = new Worker(new URL(import.meta.url), { workerData: { name, params: JSON.parse(params!) } });
  worker.on("message", (result) => process.stdout.write(JSON.stringify(result)));
} else {
  const gc = (globalThis as unknown as { gc: () => void }).gc;
  const experiment = await load(workerData.name);
  parentPort!.postMessage(
    await experiment(workerData.params, {
      gc,
      async memory() {
        gc();
        return process.memoryUsage.rss();
      },
    }),
  );
}
