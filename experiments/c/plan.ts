// 同じ1万個の関数を、1個ずつ1万モジュールに分けた場合から、1モジュールにまとめた場合まで比べる。
// 各設定を5回ずつ別プロセスで測る
export default [1, 10, 100, 1000, 10_000].flatMap((perModule) =>
  Array.from({ length: 5 }, () => ({ functions: 10_000, perModule })),
);
