// 比較の仕組みが差を見つけられるかを試すための、偽の実行対象。
// 第1引数(JSON)で指定された結果をそのまま出す。
import { appendFileSync, writeSync } from "node:fs";

const fake = JSON.parse(process.argv[2]!);
const record = process.env.BROWSER_JVM_RECORD!;
writeSync(1, Buffer.from(fake.stdout, "latin1"));
for (const line of fake.records) appendFileSync(record, JSON.stringify(line) + "\n");
process.exit(fake.exitCode);
