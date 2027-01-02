import { test } from "node:test";
import assert from "node:assert/strict";
import { runExperiment, type Environment } from "../experiments/run.ts";

/** 実験ごとの、CIで毎回動かす小さな設定。計測値は判定に使わない */
const experiments: Record<string, object> = {
  a: {},
  b: { tasks: 100, switches: 20, depth: 5 },
  c: { functions: 200, perModule: 10 },
  d: { objects: 100 },
};

for (const [name, params] of Object.entries(experiments)) {
  for (const environment of ["node", "chrome"] satisfies Environment[]) {
    test(`実験${name.toUpperCase()}がWorker内で成り立つ (${environment})`, async () => {
      const { checks } = await runExperiment(name, environment, params);
      assert.ok(checks.length > 0);
      assert.deepEqual(checks.filter((check) => !check.pass), []);
    });
  }
}
