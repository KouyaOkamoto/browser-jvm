# browser-jvm

ブラウザ内で動くJava 25専用のJVMです。現在はフェーズ1（計算が動く）です。数値の計算とstaticメソッドだけのclassは動きますが、標準ライブラリはまだ使えません。

- [実行計画](docs/PLAN.md)
- [現在の状況](docs/STATUS.md)

## 準備

Linux x64で、固定した版のJDK 25とNodeを `.toolchain/` に導入します。

```
scripts/setup.sh
source scripts/env.sh
npm test
```

## 本物のJava 25との比較

同じclassを本物のJava 25と自作JVMで動かし、標準出力、捕捉されなかった例外、終了コードを比べます。

```
npm run compare -- test/fixtures/java/Hello.java
npm run compare -- -cp ディレクトリ メインクラス 引数...
```

終了コードは、一致なら0、不一致なら1、比較できなければ2です。標準ライブラリを使うプログラムは、今は必ず「未実装」で不一致になります。`--subject java` を付けると、自作JVMの代わりに本物のJava 25をもう一度動かして、比較の仕組みを確かめられます。

例外は、投げたスレッドの名前、クラス名、メッセージ、原因、抑制された例外を比べます。スタックトレースと標準エラーは比べません。別々のスレッドが投げた例外の順番の違いは、不一致にしません。
