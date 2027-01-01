// Web Workerとして起動し、実験を1つ動かして結果をページへ送る。
import { load } from "./experiment.ts";

const scope = globalThis as unknown as {
  gc: () => void;
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
};
const receive = () => new Promise<any>((resolve) => (scope.onmessage = (event) => resolve(event.data)));

const first = receive();
scope.postMessage({ type: "ready" });
const { name, params } = await first;
try {
  const experiment = await load(name);
  const result = await experiment(params, {
    gc: scope.gc,
    async memory() {
      scope.gc();
      const answer = receive();
      scope.postMessage({ type: "memory" });
      return answer;
    },
  });
  scope.postMessage({ type: "result", result });
} catch (error) {
  scope.postMessage({ type: "error", error: String((error as Error).stack ?? error) });
}
