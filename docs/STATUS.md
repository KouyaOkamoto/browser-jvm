# 状況

次のセッションはこのファイルから始める。計画は[PLAN.md](PLAN.md)。
開発の記録は[METRICS.md](METRICS.md)。PRをマージするたびに更新する。

## 今のフェーズ

フェーズ2（Hello World）は、2027-01-02にKoyaさんが承認して終わった。フェーズ3はまだ始めていない。

## 規模

本物のJava 25（CDSなし）が `System.out.println` だけのプログラムで読み込むのは443クラス、9,110メソッド、うちnativeの宣言は336個。名前で探して結び付けられるnativeは58個、`registerNatives` などでまとめて登録されるものは166個（`-Xlog:jni+resolve=debug` で数えた。登録されても呼ばれるとは限らない）。`HashMap`、`ArrayList`、`BigDecimal` を使うと516クラスになる。

## タスク

PRはすべて `phase-2` に出す。後のブランチは前のブランチの上に積むため、番号順にマージする。

| # | 内容 | 状態 |
| --- | --- | --- |
| 1 | タスクの分け方と、オブジェクトの表現の決定（[ADR 0004](adr/0004-object-model.md)） | PR #17。マージ済み |
| 2 | オブジェクト、フィールド、配列、継承、インターフェース、キャスト、クラスの初期化 | PR #18。マージ済み |
| 3 | 例外の送出と捕捉、JVMが投げる例外のメッセージ、スタックトレース（[ADR 0005](adr/0005-exceptions.md)）。文字列の定数と `Class` オブジェクトの基本も、例外に必要なので一緒に作った | PR #19。マージ済み |
| 4 | `java.base` の起動（`System.initPhase1`）、`Class` の情報、`Unsafe`、未実装nativeの一覧の自動出力（[ADR 0006](adr/0006-boot-and-unsafe.md)）。`String`、`HashMap`、`ArrayList`、`BigDecimal` が本物と一致する | PR #21。マージ済み |
| 5 | `java.base` の起動を最後まで進める（モジュールとクラスローダー）。`System.out.println` での日本語の出力、`getStackTrace()` と `printStackTrace()`、捕捉されなかった例外の表示 | PR #22。マージ済み |
| 6 | 4つの完了条件のテスト（NodeとChrome）、標準ライブラリの配布サイズの計測 | PR #23。マージ済み |
| 7 | `phase-2` から `main` へのPRと、ゲート2の報告 | PR #25。マージ済み。Koyaさんが承認した |

## ゲート2の材料

フェーズ2の完了条件と、それを確かめるテスト。どれもNodeで本物のJava 25と比べ、下の2つ目と、1つ目と3つ目の主なプログラムはChromeでも比べている。

| 完了条件 | テスト |
| --- | --- |
| 無改造の `System.out.println` で日本語が出る | `test/console.test.ts`（`HelloWorld`、`PrintPath`、classファイルの比較） |
| `String`、`HashMap`、`ArrayList`、`BigDecimal` が一致する | `test/library.test.ts` |
| 例外のメッセージとスタックトレースのメソッド名が一致する | `test/exceptions.test.ts`、`test/console.test.ts`（`StackTraces`、`UncaughtChain`） |
| 未実装nativeの一覧が自動で出る | `test/natives.test.ts`、`npm run natives` |

- **nativeの数：** `java.base` の700個のうち、実装済み141個（うち一部だけ4個）、未実装559個。`HelloWorld` が読み込むクラスの分だけなら、未実装は100個で、どれも呼ばれない。
- **配布サイズ（`npm run size`）：** 1つにまとめて圧縮した値。今の自作JVMは、classファイルを配ってブラウザの中で変換する。変換後のWasmを配る場合も、定数やリフレクションのためにclassファイルが要る。

| 対象 | クラスの数 | そのまま (MB) | gzip (MB) | Brotli (MB) |
| --- | --- | --- | --- | --- |
| java.baseの全体、classファイル | 7,428 | 29.72 | 9.91 | 6.48 |
| java.baseの全体、変換後のWasm | 7,428 | 47.42 | 7.90 | 4.05 |
| `HelloWorld` が読み込むクラス、classファイル | 842 | 5.59 | 2.09 | 1.46 |
| `HelloWorld` が読み込むクラス、変換後のWasm | 842 | 8.08 | 1.54 | 0.90 |

## Koyaさんの決定

- リポジトリはpublicのまま進める。本体のライセンスはMIT。
- 開発用に `typescript`、`@types/node`、`playwright` とGitHub公式actionsを使ってよい。Wasmのエンコーダは自作する。
- タスクのPRは フェーズごとのブランチ（次は `phase-3`）に出す。CIが全件合格し、実装とは別のセッションのレビューで問題がなければ、承認なしでマージしてよい。
- 次を含むPRはマージ前に承認を待つ：既存テストの期待値の変更や削除やスキップ、CIの設定、PLAN.mdの完了条件と設計の決定事項、外部コードの取り込み、ライセンス関連。
- フェーズが終わったら、そのブランチから `main` へのPRを1本だけ作る。マージはKoyaさんが行う。
- ブラウザの確認は今後もChromeだけでよい。FirefoxとSafariでの実験は不要。

## ツールの版

版とSHA-256は `scripts/versions.env` と `package-lock.json` が正。JSPIにフラグが要らないNode 26（V8 14.6）を使う。Node 24（V8 13.6）ではフラグが要る。

## 終わったこと

- フェーズ0（PR #2〜#11）。実験の結果は `experiments/README.md`
- フェーズ2（PR #17〜#25）。`npm test` は98件合格、失敗0件、スキップ0件
- フェーズ1（PR #12〜#14）。`npm test` は58件合格、失敗0件。ランダムな計算プログラム1,000個（種1〜1000）で、Node、すべて振り分け方式で変換したNode、Chromeのどれも本物との差分が0個。別の種（100001〜103000）の3,000個でも、NodeとChromeの差分が0個

## 次の一手

- フェーズ3の前に、browser-containersへの組み込み要件を計画書に足すPRと、接続口の設計（ADR 0007）のPRを出した。どちらもKoyaさんの承認を待つ。
- フェーズ3は、Koyaさんの承認を受けてから始める。
- フェーズ1の「未実装で落ちる」ことを確かめるテストは、機能ができると期待値が変わる。その変更を含むPRは、Koyaさんの承認を待つ。

## 未解決の問題

- `invokedynamic`（ラムダ、ふつうの文字列の連結など）、メソッドハンドル、`VarHandle` の呼び出しはフェーズ3で作る。その命令まで進むと「未実装」で落ちる。`Arrays.sort(int[])` と `AtomicReference.compareAndSet` も、中で使っているので落ちる。テストの文字列の連結は、`javac` の `-XDstringConcat=inline` で使わない形にしている。
- プログラムの引数は「未実装」で落ちる。
- 未実装のnativeの一覧は `npm run natives` で出る。プログラムが読み込んだクラスの分だけなら、`src/jvm/main.ts` に `--missing-natives` を付ける。
- `notify` と `notifyAll` は、ロックを持っているかを確かめない。弱い参照は消えない（[ADR 0006](adr/0006-boot-and-unsafe.md)）。
- `synchronized` は、スレッドが1つなので `null` の確認だけをしている。ロックの取り合いはフェーズ4で作る。
- 利用者が作ったクラスローダーで、クラスを定義することはできない（`ClassLoader.defineClass` が未実装）。アプリのクラスは、JVMが直接探す。メソッドとコンストラクタのリフレクションは未実装。
- ファイルシステムがないので、`java.base` 以外のモジュールのパッケージ（`java.sql` など）のクラスを `Class.forName` や `loadClass` で探すと「未実装」で落ちる。それ以外の見つからないクラスは、ふつうの名前ならスタックトレースまで本物と一致する。例外は3つ（PR #22の再レビューで見つかった）：実在するクラスの配列の名前（`[LOther;`）を `loadClass` に直接渡すと「未実装」で落ちる。`:` を含む名前も「未実装」で落ちる。NUL文字を含む名前を `Class.forName` で探すと、本物にはない `loadClass` の2行がトレースに出る。
- `Math.exp`、`sin`、`pow` などは、最後の桁が本物と違うことがある。本物はJVM内蔵の計算を使い、自作JVMは `java.base` の `StrictMath` と同じコードを動かすため。Javaの仕様が許す誤差の範囲で、`StrictMath` の結果は一致する（PR #21のレビューで見つかった）。
- `String.format` と `printf`、`replaceAll` の多く、`enum` の `valueOf`、`EnumMap` は、リフレクションやラムダを使うので「未実装」で落ちる。
- シャットダウンフックと `System.exit` は「未実装」で落ちる。
- 起動に約1.5秒かかる（Node、手元）。ほとんどは、約600個のクラスをWasmに変換して作る時間。プログラムを1つ動かすたびに起動するので、ランダムテスト1,000個は約4分かかる。
- 存在しないメソッドやクラスを使ったときは、`NoSuchMethodError` などではなく「未実装」になる。
- オブジェクトやメソッド呼び出しの速さは測っていない。インターフェースの呼び出しは、1か所に多くのクラスが来ると遅い。
- ループの戻りとメソッド入口の切り替え地点は、スレッドを入れるフェーズ4で足す。`main` はすでにJSPIのスタックで動いている。
- classファイルの検証は、変換に必要な型のつじつまだけを確かめている。
- スタックの上限が本物のJavaより小さい（[ADR 0003](adr/0003-stack-limit.md)）。
- 実装とは別のセッションのレビューは、Koyaさんがセッションを起動する必要がある。
- 実験Bの切り替えが続く間は、Workerにメッセージやタイマーが届かない。イベントループに戻る仕組みをフェーズ4で決める必要がある。
- 比較コマンドは、`printStackTrace()` を何も表示しないように上書きした例外でメインクラスの初期化が失敗すると、「比較できない」（終了コード2）にする。
- 同じく、上のような初期化の失敗に加えてシャットダウンフックが `halt(1)` を呼ぶと、例外を報告しない実装と誤って「一致」になる。
