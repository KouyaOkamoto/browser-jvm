// 実験A: 別々のWasmモジュール間で、i64フィールドを持つWasmGCの型を共有できるか。
import { ModuleBuilder, op, t, type Bytes } from "../../src/wasm/encoder.ts";
import { checker, type Experiment } from "../experiment.ts";

/** Object { } と Point extends Object { long x; Object next; } を1つの再帰グループで定義する */
function defineClasses(m: ModuleBuilder, x: Bytes = t.i64) {
  const object = m.nextType;
  m.structGroup([{ fields: [] }, { fields: [x, t.refNull(object)], parent: object }]);
  return { object, point: object + 1 };
}

const compile = (m: ModuleBuilder) => new WebAssembly.Module(m.build());

/** Pointを作るモジュール */
function library() {
  const m = new ModuleBuilder();
  const { object, point } = defineClasses(m);
  m.exportFunc("create", m.define(m.func([t.i64], [t.ref(point)]), [], [
    ...op.localGet(0), ...op.refNull(object), ...op.structNew(point),
  ]));
  m.exportFunc("getX", m.define(m.func([t.refNull(point)], [t.i64]), [], [
    ...op.localGet(0), ...op.structGet(point, 0),
  ]));
  return compile(m);
}

/** 型を自分でも定義し、libraryの関数を型つきでインポートするモジュール */
function application() {
  const m = new ModuleBuilder();
  // 型の番号がlibraryとずれていても同じ型になることを確かめるため、先に別の型を置く
  m.structGroup([{ fields: [t.i32] }]);
  const { object, point } = defineClasses(m);
  const child = m.structGroup([{ fields: [t.i64, t.refNull(object), t.i64], parent: point }]);
  // Pointと同じ形だが、Java上は別のクラス
  const twin = defineClasses(m).point;
  const createType = m.func([t.i64], [t.ref(point)]);
  const getType = m.func([t.refNull(point)], [t.i64]);
  const create = m.importFunc("library", "create", createType);
  const getX = m.importFunc("library", "getX", getType);

  m.exportFunc("createAndRead", m.define(m.func([t.i64], [t.i64]), [], [
    ...op.localGet(0), ...op.call(create), ...op.structGet(point, 0),
  ]));
  m.exportFunc("writeThenLibraryReads", m.define(m.func([t.i64], [t.i64]), [t.refNull(point)], [
    ...op.i64Const(0n), ...op.call(create), ...op.localTee(1),
    ...op.localGet(0), ...op.structSet(point, 0),
    ...op.localGet(1), ...op.call(getX),
  ]));
  m.exportFunc("libraryReadsSubclass", m.define(m.func([t.i64], [t.i64]), [], [
    ...op.localGet(0), ...op.refNull(object), ...op.i64Const(7n), ...op.structNew(child), ...op.call(getX),
  ]));
  const testType = m.func([t.anyref], [t.i32]);
  for (const [name, type] of Object.entries({ isPoint: point, isChild: child, isTwin: twin })) {
    m.exportFunc(name, m.define(testType, [], [...op.localGet(0), ...op.refTest(type)]));
  }
  return compile(m);
}

/** createの戻り値の型だけが違うモジュール */
function mismatched(define: (m: ModuleBuilder) => number) {
  const m = new ModuleBuilder();
  const point = define(m);
  m.importFunc("library", "create", m.func([t.i64], [t.ref(point)]));
  return compile(m);
}

const experiment: Experiment = async () => {
  const { checks, check } = checker();
  const lib = new WebAssembly.Instance(library(), {});
  const libraryExports = lib.exports as Record<string, any>;
  const imports = { library: lib.exports };
  const app = new WebAssembly.Instance(application(), imports).exports as Record<string, any>;
  const values = [0n, 1n, -1n, 2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 63n)];

  await check("別モジュールが作ったオブジェクトのi64フィールドを直接読める", () =>
    values.every((v) => app.createAndRead(v) === v));
  await check("片方が書いたi64を、もう片方が読める", () => values.every((v) => app.writeThenLibraryReads(v) === v));
  await check("別モジュールで定義した子クラスを、親クラスとして渡せる", () =>
    values.every((v) => app.libraryReadsSubclass(v) === v));
  await check("別モジュールが作ったオブジェクトの型を判定できる", () => {
    const point = libraryExports.create(1n);
    return app.isPoint(point) === 1 && app.isChild(point) === 0;
  });

  const rejects = (module: WebAssembly.Module) => () => {
    try {
      new WebAssembly.Instance(module, imports);
      return "リンクできてしまった";
    } catch (error) {
      return error instanceof WebAssembly.LinkError || error;
    }
  };
  await check("フィールドの型が違えば、リンクが失敗する", rejects(mismatched((m) => defineClasses(m, t.i32).point)));
  await check("再帰グループの分け方が違えば別の型になり、リンクが失敗する", rejects(mismatched((m) => {
    const object = m.structGroup([{ fields: [] }]);
    return m.structGroup([{ fields: [t.i64, t.refNull(object)], parent: object }]);
  })));

  return {
    checks,
    measurements: { sameShapeClassIsIndistinguishable: app.isTwin(libraryExports.create(1n)) === 1 },
  };
};
export default experiment;
