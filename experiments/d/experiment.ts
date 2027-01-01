// 実験D: WasmGCのオブジェクトをWeakRefで参照できるか。回収されることまで確かめる。
import { ModuleBuilder, op, t } from "../../src/wasm/encoder.ts";
import { checker, type Experiment } from "../experiment.ts";

interface Exports {
  create(value: bigint): object;
  getValue(object: object): bigint;
  keep(object: object): void;
  clear(): void;
}

function instantiate(): Exports {
  const m = new ModuleBuilder();
  const object = m.structGroup([{ fields: [t.i64] }]);
  const kept = m.global(t.refNull(object), op.refNull(object));
  m.exportFunc("create", m.define(m.func([t.i64], [t.ref(object)]), [], [...op.localGet(0), ...op.structNew(object)]));
  m.exportFunc("getValue", m.define(m.func([t.anyref], [t.i64]), [], [
    ...op.localGet(0), ...op.refCast(object), ...op.structGet(object, 0),
  ]));
  m.exportFunc("keep", m.define(m.func([t.refNull(object)], []), [], [...op.localGet(0), ...op.globalSet(kept)]));
  m.exportFunc("clear", m.define(m.func([], []), [], [...op.refNull(object), ...op.globalSet(kept)]));
  return new WebAssembly.Instance(new WebAssembly.Module(m.build())).exports as unknown as Exports;
}

/** WeakRefは作った直後のジョブの間は参照先を保つので、イベントループに戻ってからGCする */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

const experiment: Experiment = async ({ objects }, host) => {
  const { checks, check } = checker();
  const wasm = instantiate();
  const collect = async () => {
    for (let i = 0; i < 3; i++) {
      await nextTask();
      host.gc();
    }
    await nextTask();
  };
  const countAlive = (refs: WeakRef<object>[]) => refs.filter((ref) => ref.deref() !== undefined).length;
  const createWeak = (count: number) =>
    Array.from({ length: count }, (_, i) => new WeakRef(wasm.create(BigInt(i))));

  await check("WeakRefから同じオブジェクトを取り出し、Wasmでフィールドを読める", () => {
    const object = wasm.create(2n ** 63n - 1n);
    const target = new WeakRef(object).deref();
    return target === object && wasm.getValue(target) === 2n ** 63n - 1n;
  });

  let aliveAfterGc = -1;
  await check("どこからも参照されなくなったオブジェクトは、GCで回収される", async () => {
    const refs = createWeak(objects);
    await collect();
    aliveAfterGc = countAlive(refs);
    return aliveAfterGc === 0 || `${objects}個のうち${aliveAfterGc}個が残った`;
  });

  await check("Wasmのグローバル変数が参照する間は残り、外すと回収される", async () => {
    const ref = (() => {
      const object = wasm.create(5n);
      wasm.keep(object);
      return new WeakRef(object);
    })();
    await collect();
    const whileKept = countAlive([ref]);
    wasm.clear();
    await collect();
    return (whileKept === 1 && countAlive([ref]) === 0) || `参照中${whileKept}個、解除後${countAlive([ref])}個`;
  });

  await check("FinalizationRegistryで、全オブジェクトの回収の通知を受け取れる", async () => {
    const notified = new Set<number>();
    const registry = new FinalizationRegistry<number>((id) => notified.add(id));
    (() => {
      for (let i = 0; i < objects; i++) registry.register(wasm.create(BigInt(i)), i);
    })();
    await collect();
    // 通知は後から届くことがあるので、少しだけ待つ
    for (let i = 0; i < 100 && notified.size < objects; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return notified.size === objects || `${objects}個のうち${notified.size}個だけ通知された`;
  });

  await check("WeakMapのキーに使える", () => {
    const map = new WeakMap<object, string>();
    const [a, b] = [wasm.create(1n), wasm.create(1n)];
    map.set(a, "a");
    return map.get(a) === "a" && !map.has(b);
  });

  return { checks, measurements: { objects, aliveAfterGc } };
};
export default experiment;
