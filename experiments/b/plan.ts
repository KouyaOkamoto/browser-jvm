// 本番に近い深さと、処理の数による違いを見る。各設定を5回ずつ別プロセスで測る
export default [
  { tasks: 100, switches: 1000, depth: 1 },
  { tasks: 100, switches: 1000, depth: 10 },
  { tasks: 100, switches: 1000, depth: 100 },
  { tasks: 1, switches: 100_000, depth: 1 },
  { tasks: 1000, switches: 100, depth: 1 },
].flatMap((params) => Array.from({ length: 5 }, () => params));
