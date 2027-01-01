// 自作JVMの入口。フェーズ0ではclassを実行せず、未実装のエラーで必ず落とす。
import { appendFileSync } from "node:fs";

const EXIT_UNIMPLEMENTED = 70;

const [option, , mainClass] = process.argv.slice(2);
if (option !== "-cp" || !mainClass) {
  console.error("使い方: node src/jvm/main.ts -cp ディレクトリ メインクラス [引数...]");
  process.exit(2);
}

const method = `${mainClass}.main`;
// 比較コマンドが結果を読み取るための記録
if (process.env.BROWSER_JVM_RECORD) {
  appendFileSync(process.env.BROWSER_JVM_RECORD, JSON.stringify({ type: "unimplemented", method }) + "\n");
}
console.error(`browser-jvm: 未実装: ${method}`);
process.exit(EXIT_UNIMPLEMENTED);
