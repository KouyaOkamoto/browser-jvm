# 開発の記録

AIを使った開発の実例として、フェーズごとの時間、判断、不具合、間違いを残す。作業の状況は[STATUS.md](STATUS.md)、計画は[PLAN.md](PLAN.md)。

PRをマージするたびに更新する。最終更新は2027-01-02 17:58で、フェーズ2が終わり、フェーズ3の前。

## 読み方

- 時刻はすべて日本時間。PRとCIの時刻はGitHubの記録による。
- **出典の印：** 印のないものは、PR、コミット、CI、レビューで確かめられる。「会話」は実装したAIのセッションの記録、「チャンネル」はKoyaさんと別のAIセッションとのやり取りの記録で確かめた。どちらもこのリポジトリからは確かめられない。「チャンネル」は、実装したAIが直接見たものではなく、伝えられた内容である。
- **待ち時間：** 実装したAIが作業を止めてから、次の連絡で再開するまで。「Koyaさんの回答、承認、マージ待ち」「Koyaさんのレビュー依頼待ち」「別セッションのレビュー」の3つに分けた。レビューは、Koyaさんが別セッションに依頼して始まる。最後の行は、依頼から、レビューが投稿されて作業を再開するまで。分単位の概算で、待つ間に別の作業を進めた時間は数えない。
- **不具合：** 正しく動かなかったものを原因ごとに1件と数えた。未実装の機能、テストの不足、文書の誤りは数えず、別に書く。見つけた方法は、最初に気づいたものだけを数える。
- **「手元」の列：** 依頼された分類にないので足した。AIはpushの前に、CIと同じテストを手元で動かしている。そのため、比較テストで見つかった不具合もほとんどは手元で出たもので、失敗したCIの記録は残っていない。
- 手元で見つけてすぐ直した小さな間違い（型の誤りなど）は、全部は記録されていない。件数は「少なくともこれだけ」と読む。
- PRをマージしたアカウントは、GitHubではすべてKoyaさんになる。AIの操作も同じアカウントで行われるためで、誰がマージしたかは「会話」で確かめた。

## まとめ

| | フェーズ0 | フェーズ1 | フェーズ2 |
| --- | --- | --- | --- |
| 開始 | 01-02 01:53（会話） | 01-02 11:31（会話） | 01-02 12:47（会話） |
| 完了（`main` へのマージ） | 01-02 11:27 | 01-02 12:44 | 01-02 17:44 |
| 開始から完了まで | 9時間34分 | 1時間12分 | 4時間57分 |
| Koyaさんの回答、承認、マージ待ち（会話） | 31分 | 14分 | 約2時間10分 |
| Koyaさんのレビュー依頼待ち（会話、チャンネル） | 約8時間30分 | 約14分 | 約2分と、内訳が不明の11分の一部 |
| **Koyaさんを待った時間の合計** | **約9時間** | **約28分** | **約2時間12分〜2時間23分（内訳が不明のため）** |
| 別セッションのレビュー（会話、チャンネル） | 約11分 | 約18分 | 約26分と、内訳が不明の11分の一部 |
| マージしたPR | 11本 | 5本 | 9本 |
| Koyaさんの承認や判断 | 13回 | 3回 | 6回 |
| 見つかった不具合 | 12件 | 9件 | 15件 |
| テスト（合格／失敗／スキップ） | 36／0／0 | 58／0／0 | 98／0／0 |
| 未実装nativeの残り | 対象外 | 対象外 | 700個のうち559個 |
| 標準ライブラリの配布サイズ | 対象外 | 対象外 | 6.48MB（圧縮後） |

待ち時間には、`main` へのマージから次のフェーズの承認までの時間（フェーズ0は4分半、フェーズ1は3分、フェーズ2は5分）も含む。

### 不具合を見つけた方法

| 方法 | フェーズ0 | フェーズ1 | フェーズ2 | 合計 |
| --- | --- | --- | --- | --- |
| 本物のJavaとの比較テスト | 0 | 1 | 9 | 10 |
| その他のCI | 0 | 0 | 0 | 0 |
| 別セッションのレビュー | 10 | 6 | 3 | 19 |
| Koyaさんの指摘 | 0 | 0 | 0 | 0 |
| 手元（比較以外のテスト、AI自身の気づき） | 2 | 2 | 3 | 7 |
| 合計 | 12 | 9 | 15 | 36 |

- CIは54回動き（17:56時点）、失敗は0回だった。CIで初めて見つかった不具合もない。
- フェーズ0は自作JVMがまだ動かないので、不具合はすべて比較コマンドのもの。
- フェーズ2の15件のうち、1件は直していない（下の「不具合」）。残りは、見つかったPRの中で直した。

## フェーズ0：土台と実現性の確認

### 時間

AIは02:19に「実装と実験はすべて終わった」と報告した（会話）。その後のレビューで比較コマンドの不具合が見つかり、3回直して、完了は11:27になった。

| 止まっていた時間（会話） | 長さ | 待っていたもの |
| --- | --- | --- |
| 01:54〜02:09 | 15分 | 質問3件への回答と、[#1](https://github.com/KouyaOkamoto/browser-jvm/pull/1)のマージ |
| 02:19〜02:24 | 5分 | [#2](https://github.com/KouyaOkamoto/browser-jvm/pull/2)の承認と、#3〜#7のレビュー（承認待ちに数えた） |
| 02:27〜02:29 | 2分 | #3〜#7のレビュー。依頼待ちは0分 |
| 02:33〜02:39 | 6分 | [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)のレビュー。依頼（02:35）まで2分、その後4分 |
| 02:41〜10:50 | 8時間8分 | [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)の再レビュー。**依頼（10:48）まで約8時間6分**、その後2分 |
| 10:54〜11:19 | 25分 | [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)の2回目の再レビュー。依頼（11:16）まで22分、その後3分 |
| 11:21〜11:31 | 11分 | [#10](https://github.com/KouyaOkamoto/browser-jvm/pull/10)と[#11](https://github.com/KouyaOkamoto/browser-jvm/pull/11)のマージ、フェーズ1の承認 |

### PRと判断

マージしたPRは11本（[#1](https://github.com/KouyaOkamoto/browser-jvm/pull/1)〜[#11](https://github.com/KouyaOkamoto/browser-jvm/pull/11)）。#1、#2、#10、#11はKoyaさん、#3〜#9はAIがマージした（会話）。

| # | 時刻 | Koyaさんの承認や判断 | 出典 |
| --- | --- | --- | --- |
| 1 | 01:53 | フェーズ0だけを進めるよう依頼 | 会話 |
| 2 | 02:04 | 計画書の[#1](https://github.com/KouyaOkamoto/browser-jvm/pull/1)を `main` にマージ | GitHub |
| 3 | 02:07 | PRの運用を変更。タスクのPRはフェーズのブランチに出し、別セッションのレビューとCIに通れば承認なしでマージしてよい | チャンネル。会話では02:08 |
| 4 | 02:09 | リポジトリはpublicのまま、ライセンスはMIT | 会話。MITのコミットは02:02、[`ae35048`](https://github.com/KouyaOkamoto/browser-jvm/commit/ae350480c0286004ed00ebef6a9e96308893ce7b) |
| 5 | 02:09 | フェーズ0の自作JVMは入口だけ作る | 会話 |
| 6 | 02:09 | 開発用の依存とGitHub公式のactionsを使ってよい | 会話 |
| 7 | 02:22 | CIの設定を含む[#2](https://github.com/KouyaOkamoto/browser-jvm/pull/2)をマージ | GitHub |
| 8 | 02:24 | 確認するブラウザはChromeだけでよい | チャンネル、会話 |
| 9 | 02:25 | 別セッションでのレビューを承認 | チャンネルのみ |
| 10 | 02:26 | 計画書の完了条件を変える[#8](https://github.com/KouyaOkamoto/browser-jvm/pull/8)を承認 | チャンネル、会話 |
| 11 | 11:25 | 文書だけの[#10](https://github.com/KouyaOkamoto/browser-jvm/pull/10)をマージ | GitHub |
| 12 | 11:27 | フェーズ0の成果を `main` に入れる[#11](https://github.com/KouyaOkamoto/browser-jvm/pull/11)をマージ | GitHub |
| 13 | 11:31 | ゲート0を承認し、フェーズ1へ | チャンネル、会話 |

このほかに、[#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)のレビューと再レビューを3回依頼した（02:35、10:48、11:16。チャンネルのみ）。

### 不具合（12件）

- **レビュー 10件**
  - [#3](https://github.com/KouyaOkamoto/browser-jvm/pull/3)で5件：記録用の仕組みがプログラムから見える。複数スレッドの例外を順番で比べる。捕捉済みの例外を取り違える。メッセージの `Caused by: ` で原因が増える。`addSuppressed` で付けた例外を記録せず、そこだけが違っても「一致」になる（レビューでは「制限」として指摘された）。
  - [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)の1回目で2件：記録に失敗すると誤って「一致」になる。`Error: Main method` と書くプログラムを起動の失敗と読み違える。
  - [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)の2回目で2件：初期化に失敗した記録が消え、誤って「一致」になる。原因は、`printStackTrace()` を上書きした例外と、初期化中のメモリ不足の2つ。
  - [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)の3回目で1件：めずらしい書き方が2つ重なると、誤って「一致」になる。**直していない。** [STATUS.md](STATUS.md)に残した。
- **手元 2件**
  - クラスの初期化の失敗を記録できない（先に書いたテストの失敗で気づいた。会話）。
  - クラス名が `Recorder` だと比較できない（[#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)の修正中に気づいた）。

### テスト

- [#11](https://github.com/KouyaOkamoto/browser-jvm/pull/11)のマージ後の `main` で、36件合格、失敗0件、スキップ0件（[CI](https://github.com/KouyaOkamoto/browser-jvm/actions/runs/53235790666)）。

### 不具合に数えなかった誤り

- 実験Bの計測値が、コンパイルを含む1回目を除いた2回目のものだと `experiments/README.md` に書いていなかった（[#5](https://github.com/KouyaOkamoto/browser-jvm/pull/5)のレビュー）。

## フェーズ1：計算が動く

### 時間

| 止まっていた時間（会話） | 長さ | 待っていたもの |
| --- | --- | --- |
| 11:52〜12:09 | 17分 | #12〜#14のレビュー。依頼（11:58）まで6分、その後11分 |
| 12:15〜12:30 | 15分 | #13の再レビューと、#14の追加分のレビュー。依頼（12:23）まで8分、その後7分 |
| 12:33〜12:47 | 14分 | [#15](https://github.com/KouyaOkamoto/browser-jvm/pull/15)と[#16](https://github.com/KouyaOkamoto/browser-jvm/pull/16)のマージ、フェーズ2の承認 |

### PRと判断

マージしたPRは5本（[#12](https://github.com/KouyaOkamoto/browser-jvm/pull/12)〜[#16](https://github.com/KouyaOkamoto/browser-jvm/pull/16)）。#15、#16はKoyaさん、#12〜#14はAIがマージした（会話）。

| # | 時刻 | Koyaさんの承認や判断 | 出典 |
| --- | --- | --- | --- |
| 1 | 12:43 | 文書だけの[#15](https://github.com/KouyaOkamoto/browser-jvm/pull/15)をマージ | GitHub |
| 2 | 12:44 | フェーズ1の成果を `main` に入れる[#16](https://github.com/KouyaOkamoto/browser-jvm/pull/16)をマージ | GitHub |
| 3 | 12:46 | フェーズ2の着手を承認 | チャンネル、会話 |

- レビューと再レビューを2回依頼した（11:58、12:23。チャンネルのみ）。
- [#16](https://github.com/KouyaOkamoto/browser-jvm/pull/16)は、最新のコミットのCIが終わる前にマージされた。そのCIは約1分半後に合格した。

### 不具合（9件）

- **比較テスト 1件**
  - スタックの上限が小さすぎて、本物では動くプログラムが `StackOverflowError` になる（会話）。上限を上げて直した（[`598be6b`](https://github.com/KouyaOkamoto/browser-jvm/commit/598be6bc2ece9df92c83a567facd1c25475a2458)、[ADR 0003](adr/0003-stack-limit.md)）。
- **レビュー 6件**
  - [#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)で4件：`main` の引数が黙って `null` になる。親インターフェースの初期化を黙って飛ばす。変数の多い再帰が `StackOverflowError` にならずに落ちる。分岐がとても多いメソッドを変換できない。
  - [#12](https://github.com/KouyaOkamoto/browser-jvm/pull/12)で2件：壊れた名前を受け入れる。存在しない版69.5を受け入れる。
- **手元 2件**
  - 制御フローを「振り分け方式」で変換すると、Wasmが不正になることがある（Wasmの検証テストの失敗。会話）。[`598be6b`](https://github.com/KouyaOkamoto/browser-jvm/commit/598be6bc2ece9df92c83a567facd1c25475a2458)で直した。
  - ランダムテストの生成器が、何も出力しないプログラムを作る（[#14](https://github.com/KouyaOkamoto/browser-jvm/pull/14)）。

不具合とは別に、レビューはテストの不足を3つ見つけた。[#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)の2つは「わざと壊しても、テストが気づかない」箇所で、テストを足した。[#12](https://github.com/KouyaOkamoto/browser-jvm/pull/12)の1つは、定数プールの数値をJava標準の結果と比べていないこと。[#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)の境界値テストで間接的に確かめているため、テストは足していない。

### テスト

- [#16](https://github.com/KouyaOkamoto/browser-jvm/pull/16)のマージ後の `main` で、58件合格、失敗0件、スキップ0件（[CI](https://github.com/KouyaOkamoto/browser-jvm/actions/runs/53243748865)）。
- このほかに、ランダムな計算プログラム3,000個（種100001〜103000）を本物と比べ、差は0個だった（[#14](https://github.com/KouyaOkamoto/browser-jvm/pull/14)）。

## フェーズ2：Hello World

### 時間

12:47に始めた（会話）。[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)は13:04、[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)は13:36（どちらもCIの完了）から承認とレビューを待てる状態だったが、その間も次の作業を進めた。

| 止まっていた時間（会話） | 長さ | 待っていたもの |
| --- | --- | --- |
| 14:29〜14:59 | 30分 | #18〜#23のレビューと、[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)と[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)の承認。承認（14:31）まで2分、レビューの依頼（14:33。チャンネル）まで2分、その後26分 |
| 15:14〜15:25 | 11分 | [#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)と[#23](https://github.com/KouyaOkamoto/browser-jvm/pull/23)の再レビュー。依頼の時刻は、実装したAIには分からない |
| 15:42〜17:50 | 2時間8分 | ゲート2の報告への返事と、[#24](https://github.com/KouyaOkamoto/browser-jvm/pull/24)と[#25](https://github.com/KouyaOkamoto/browser-jvm/pull/25)のマージ |

### PRと判断

マージしたPRは9本（[#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)〜[#25](https://github.com/KouyaOkamoto/browser-jvm/pull/25)）。[#24](https://github.com/KouyaOkamoto/browser-jvm/pull/24)と[#25](https://github.com/KouyaOkamoto/browser-jvm/pull/25)はKoyaさん、[#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)〜[#23](https://github.com/KouyaOkamoto/browser-jvm/pull/23)はAIがマージした（会話）。[#24](https://github.com/KouyaOkamoto/browser-jvm/pull/24)は文書だけのPRで、別セッションのレビューは受けていない。

| # | 時刻 | Koyaさんの承認や判断 | 出典 |
| --- | --- | --- | --- |
| 1 | 13:25 | この記録を残すことと、フェーズ2の完了報告に3項目を足すことを依頼 | 会話 |
| 2 | 14:30 | 既存テストの期待値を変える[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)と[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)のマージを、レビューで問題がなければという条件で承認 | チャンネル、会話 |
| 3 | 15:02 | [#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)のレビューの指摘を、違いとして書き残すのではなく、直すと判断 | チャンネル |
| 4 | 17:37 | 文書だけの[#24](https://github.com/KouyaOkamoto/browser-jvm/pull/24)をマージ | GitHub |
| 5 | 17:44 | フェーズ2の成果を `main` に入れる[#25](https://github.com/KouyaOkamoto/browser-jvm/pull/25)をマージ | GitHub |
| 6 | 17:49 | フェーズ2を承認。フェーズ3の前に、browser-containersへの組み込み要件を計画書に足し、接続口の設計をADRにまとめるよう依頼 | チャンネル、会話 |

- [#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)のレビューを1回依頼した（12:52。チャンネルのみ）。#18〜#23のレビューは14:33に依頼され（チャンネルのみ）、14:59に投稿された。[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)と[#23](https://github.com/KouyaOkamoto/browser-jvm/pull/23)の再レビューは15:25に投稿され、どちらも問題なし。
- **期待値の変更：** [#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)と[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)は、既存テストの期待値を変える。「未実装で落ちる」と確かめていたプログラムが動くようになったためで、本物との一致を確かめるテストに移した。

### 不具合（15件）

- **比較テスト 9件**
  - `null` の定数の型を間違え、Wasmが不正になる（[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)、会話）。
  - 別のパッケージのクラスを挟むと、メソッドの上書きを間違える（[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)、会話）。
  - `NullPointerException` のメッセージが、本物と違う場合がある（[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)、会話）。
  - `ClassCastException` のメッセージで、標準ライブラリのクラスをアプリのクラスと間違える（[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)、会話）。
  - 配列の `Class` オブジェクトの情報が足りず、`getSuppressed` が失敗する（[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)、会話）。
  - 見つからない配列のクラスと、型の記述子を渡したときの、`ClassNotFoundException` のメッセージが違う。原因が別なので2件（[#21](https://github.com/KouyaOkamoto/browser-jvm/pull/21)、会話）。
  - `StackTraceElement` にモジュールの版が入らない（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)、会話）。
  - 捕捉されなかった例外をJavaのハンドラに渡すときに、引数が抜けて内部エラーになる（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)、会話）。
- **レビュー 3件**
  - NUL文字を含む名前を `Class.forName` で探すと、本物にはない2行がスタックトレースに出る（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)の再レビュー）。**直していない。** [STATUS.md](STATUS.md)に残した。
  - `Class.forName` が失敗したときのスタックトレースから、メソッドが2つ抜ける（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)）。
  - 深すぎる継承に上限の検査がない。設計の段階で[#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)のレビューが上限を指摘した。実装で内部エラーになることを確かめ、[`255aef0`](https://github.com/KouyaOkamoto/browser-jvm/commit/255aef0839af39dcae3bae9e055b0f2fc8c23e54)で直した。
- **手元 3件**
  - 登録したシャットダウンフックが、黙って動かない（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)）。PRの説明に制限を書いていて気づいた。
  - ランダムテストの生成器が、途中で例外で終わるプログラムを作りすぎる（[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)、会話）。
  - ランダムテストの生成器が、大きすぎてコンパイルできないプログラムを作る（[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)、会話）。

不具合とは別に、AIが実装をわざと壊して試し、[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)でテストが見逃す箇所を2つ見つけた（親クラスの初期化の順番、定数のフィールド）。どちらもテストを足した。

### 不具合に数えなかった誤り

- **設計の不足3点**（[#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)のレビュー）：[ADR 0004](adr/0004-object-model.md)の最初の版に、宣言せずに受け継いだメソッドの番号、初期化の確認が要る範囲、JavaScriptからJavaを呼ぶときの規則がなかった。実装前に指摘され、[`255aef0`](https://github.com/KouyaOkamoto/browser-jvm/commit/255aef0839af39dcae3bae9e055b0f2fc8c23e54)でADRに足した。
- **nativeの数え方**（[#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)のレビュー）：[STATUS.md](STATUS.md)に「実際に結び付けられるnativeは約60個」と書いた。まとめて登録される166個が抜けていた。ゲート2の判断材料になる数だった。
- **この記録の最初の版**（[#20](https://github.com/KouyaOkamoto/browser-jvm/pull/20)のレビュー）：Koyaさんを待った時間を「レビュー待ち」に入れ、不具合4件を数え落とし、設計と文書の誤りを書いていなかった。次の「AIが間違えた場面」に書く。

- **nativeの数え方、2回目**（[#21](https://github.com/KouyaOkamoto/browser-jvm/pull/21)のレビュー）：`notify` と `notifyAll` は、ロックを持たずに呼ぶと本物と違うのに、「一部だけ実装」に数えていなかった。[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)で直した。
- **古い数の残り**（[#23](https://github.com/KouyaOkamoto/browser-jvm/pull/23)のレビュー）：[STATUS.md](STATUS.md)に、未実装のnativeの数が2通り書いてあった。

[#21](https://github.com/KouyaOkamoto/browser-jvm/pull/21)のレビューは、`Math.exp` などの最後の桁が本物と違うことも見つけた。Javaの仕様が許す範囲なので、不具合には数えず、[STATUS.md](STATUS.md)に書いた。

### テスト

| 時点 | 合格 | 失敗 | スキップ |
| --- | --- | --- | --- |
| [#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)（マージ済み） | 58 | 0 | 0 |
| [#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)（マージ済み） | 69 | 0 | 0 |
| [#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)（マージ済み） | 77 | 0 | 0 |
| [#21](https://github.com/KouyaOkamoto/browser-jvm/pull/21)（マージ済み） | 87 | 0 | 0 |
| [#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)（マージ済み、手元） | 97 | 0 | 0 |
| [#23](https://github.com/KouyaOkamoto/browser-jvm/pull/23)（マージ済み） | 98 | 0 | 0 |

### 未実装nativeの残りと配布サイズ

- **残り数：** `java.base` の700個のうち、実装済み141個（うち一部だけ4個）、未実装559個（`npm run natives`）。
- **配布サイズ：** `java.base` の全体のclassファイルが29.72MB、Brotliで圧縮して6.48MB。`println` だけのプログラムが読み込む842クラスなら、圧縮して1.46MB（`npm run size`）。

## フェーズ3：Javaの言語機能とリフレクション（途中）

2027-01-02 23:12（[#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)のマージ）までの記録。上の「まとめ」には、まだ入れていない。フェーズ2の終わりの記録（[#28](https://github.com/KouyaOkamoto/browser-jvm/pull/28)）がマージされてから入れる。

### 時間

- 開始は18:09ごろ（会話）。接続口の設計に関わらない作業を始めてよい、という承認による。
- 承認とレビューを待つ間も、別のタスクを進めた。作業が止まった時間は、フェーズの終わりにまとめる。
- [#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)は、19:04に出して23:12にマージした。レビューの投稿は22:48、マージの承認は22:37。

### PRと判断

マージしたPRは1本（[#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)）。Koyaさんの承認を受けて、AIがマージした（会話）。

| # | 時刻 | Koyaさんの承認や判断 | 出典 |
| --- | --- | --- | --- |
| 1 | 18:09ごろ | 組み込みの進め方5点を承認。CheerpJの配信元につながる環境の追加を依頼 | 会話 |
| 2 | 不明 | `cheerpj.com` への接続を環境に追加するよう依頼し、承認画面で許可 | 会話 |
| 3 | 22:17 | CheerpJを配信元から読み込んで動かすことを承認 | チャンネル |
| 4 | 22:37 | レビューで問題がなければ、フェーズ3のPRをマージしてよいと承認。既存テストの期待値を変える[#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)を含む | チャンネル |

- **期待値の変更：** [#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)は、既存テストの期待値を変える。「未実装で落ちる」と確かめていたプログラムが動くようになったため。レビューでは、確認を弱める変更ではないとされた。

### 不具合（ここまで7件）

- **比較テスト 1件：** `java.lang.reflect.Method` を起動中に初期化せず、メソッドハンドルのクラスを作るところで `InternalError` になる（[#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)、会話）。
- **別セッションのレビュー 4件**
  - クラスパスが `.` のとき、実在するファイルを黙って「ない」と答える（[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)）。直した。
  - クラスを2度定義したときのメッセージの終わりが、本物と違う（[#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)）。[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)で直した。
  - `getProtectionDomain().getCodeSource()` が `null` になる（[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)）。直していない。
  - システムプロパティ `jdk.image.map.all` が、本物にないのに見える（[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)）。直していない。
- **手元 2件**
  - `int` などの型のモジュールが `null` になる（[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)、会話）。既存のテストで見つけた。
  - メインクラスを起動前に変換していて、ほかのモジュールのクラスが見つからない（[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)、会話）。

### テスト

| 時点 | 合格 | 失敗 | スキップ | 未実装native（700個中） |
| --- | --- | --- | --- | --- |
| [#29](https://github.com/KouyaOkamoto/browser-jvm/pull/29)（マージ済み） | 105 | 0 | 0 | 499 |
| [#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)（直した後、手元） | 110 | 0 | 0 | 492 |
| [#31](https://github.com/KouyaOkamoto/browser-jvm/pull/31)（手元） | 114 | 0 | 0 | 467 |

## AIが間違えた場面

影響が大きいものと、手戻りになったものを選んだ。上の「不具合」と重なるものもある。

### 比較コマンドが、違う結果を「一致」と判定した（フェーズ0）

- **間違い：** [#3](https://github.com/KouyaOkamoto/browser-jvm/pull/3)の不具合を直した[`aac6c50`](https://github.com/KouyaOkamoto/browser-jvm/commit/aac6c50257b85a3e45efc0c340573cc8e42bf0cf)で、例外の記録に失敗すると「例外なし」と扱うようにしてしまった。自作JVMの間違いを見逃す、もっと悪い不具合になった。
- **気づいた仕組み：** 別セッションのレビュー。[`b044def`](https://github.com/KouyaOkamoto/browser-jvm/commit/b044def1c95227864ca6eb06f316585522dfbcaa)で直したが、2回目のレビューで、初期化に失敗した場合に同じ問題が残っていると分かった。
- **直し方：** 個別の穴をふさぐのをやめ、「失敗したのに理由の記録がなければ、比較できないエラーにする」という検査を足した（[`5e80332`](https://github.com/KouyaOkamoto/browser-jvm/commit/5e80332d68913e8269c797da4bad77786623feb9)）。
- **残ったもの：** 3回目のレビューで、めずらしい組み合わせが1つ残っていると分かった。直していない。
- **レビューの見落とし：** `printStackTrace()` を上書きすると誤って「一致」になる問題は、1回目のレビューの対象（`aac6c50`）にもあった。レビューしたAIは見つけられず、2回目の[レビュー](https://github.com/KouyaOkamoto/browser-jvm/pull/9)に「前回のうちに伝えるべき点でした」と書いた。その分、再レビューが1回増えた。別のAIに見せても、見落としはなくならない。

AIが書いたテストとCIは、どの段階でもすべて合格していた。

### 「未実装なら必ず落とす」という決まりに反した（フェーズ1）

- **間違い：** `main` の引数を黙って `null` にし、親インターフェースの初期化を黙って飛ばした。計画書の禁止事項に反する。コードのコメントには「引数を使うメソッドは未実装になる」と、事実と違うことを書いていた。
- **気づいた仕組み：** 別セッションのレビュー（[#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)）。
- **直し方：** 失敗するテストで再現し（[`488c078`](https://github.com/KouyaOkamoto/browser-jvm/commit/488c078e16856530356b3b3bd6f0e9c6c61aac59)）、正しい値を渡すか、「未実装」で落とすようにした（[`76832a7`](https://github.com/KouyaOkamoto/browser-jvm/commit/76832a7c018b639dbb7f266a81d4c095ee3af289)）。

### スタックの使用量を少なく見積もった（フェーズ1）

- **間違い：** 変数の多い再帰で、`StackOverflowError` になる前に自作JVMごと落ちた。[ADR 0003](adr/0003-stack-limit.md)に「実際より小さくならないように選ぶ」と自分で書いた条件を満たしていなかった。
- **気づいた仕組み：** 別セッションのレビュー（[#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)）。AIのテストには、変数の多い形がなかった。
- **直し方：** 168種類の再帰を測り、見積もりを1.5倍にした（[`76832a7`](https://github.com/KouyaOkamoto/browser-jvm/commit/76832a7c018b639dbb7f266a81d4c095ee3af289)）。
- **続きの間違い：** AIは初め、この数を「216種類」と報告した。自分で気づいて168種類に訂正した（会話）。

### メソッドの上書きを間違えた（フェーズ2）

- **間違い：** 別のパッケージのクラスを挟んだ継承で、呼ぶメソッドを間違えた。本物は100、自作JVMは1を返した。
- **気づいた仕組み：** 本物のJavaとの比較テスト（会話）。[#17](https://github.com/KouyaOkamoto/browser-jvm/pull/17)のレビューも同じ規則を補足で指摘していたが、AIがそれを読んだのは直した後だった（会話）。
- **直し方：** 上書きできる番号を、最新の1つではなくすべて置き換えるようにした（[`2c6fa7f`](https://github.com/KouyaOkamoto/browser-jvm/commit/2c6fa7fbe4e15804fc0b95dc7acfff780b7919e8)）。

### 自分で書いたテストが不十分だった（フェーズ1と2）

- **間違い：** 実装をわざと壊しても、テストが合格してしまう箇所があった。
- **気づいた仕組み：** フェーズ1の2か所は別セッションのレビュー（[#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)）。フェーズ2の2か所は、同じ方法をAI自身が使って見つけた（[#18](https://github.com/KouyaOkamoto/browser-jvm/pull/18)）。
- **直し方：** それぞれにテストを足し、壊すと失敗することを確かめた。

### 先に書いたテストを、実装中に書き換えた（フェーズ0と1）

- **間違い：** 実装前に書いたテスト（[`9687200`](https://github.com/KouyaOkamoto/browser-jvm/commit/96872000be5b9305e78079ad34d0cfe988fefb4e)）に誤りがあり、実装のコミット（[`598be6b`](https://github.com/KouyaOkamoto/browser-jvm/commit/598be6bc2ece9df92c83a567facd1c25475a2458)）で3か所を書き換えた。[#13](https://github.com/KouyaOkamoto/browser-jvm/pull/13)の説明には「既存テストの期待値は変えていません」と書いた。マージ先のテストについては正しいが、同じPRの中での書き換えには触れていなかった。
  - 出力の行数を、見込みの「30,000行より多い」から、実際の29,487行に変えた。
  - 終わらないループがあり時間切れになったテスト用プログラムを、必ず終わる形に直した。
  - 「正しいWasmを作る」ことだけを確かめるテストを、「本物と一致する」ことを確かめるテストに置き換えた。
- **気づいた仕組み：** テストの誤りは、実装後の失敗で気づいた（会話）。説明の不足は、この記録のために履歴を見直して気づいた。レビューでは指摘されなかった。
- **フェーズ0の分：** [#9](https://github.com/KouyaOkamoto/browser-jvm/pull/9)でも、先にコミットしたテスト用プログラム `InitOverrideSilent.java` を、修正のコミットで書き換えた（ラムダを普通のクラスに変えた。確かめる内容は同じ）。[#3](https://github.com/KouyaOkamoto/browser-jvm/pull/3)では、先に書いたテストの条件を厳しくした。[#20](https://github.com/KouyaOkamoto/browser-jvm/pull/20)のレビューが指摘した。
- **直し方：** コードは直していない。今後、同じPRの中で先に書いたテストを変えたときは、説明に書く。

### ランダムテストの生成器が、意味のないプログラムを作った（フェーズ1と2）

- **間違い：** フェーズ1では、何も出力せずに終わるプログラムができた。フェーズ2では、途中で例外で終わるプログラムが多すぎ、コンパイルできない大きさのプログラムもできた。
- **気づいた仕組み：** ランダムテスト自身の条件（「何も出力しないプログラムを許さない」「7割以上が正常に終わる」）と、`javac` のエラー。フェーズ2の分は会話。
- **直し方：** 条件は変えずに、生成器を直した（[#14](https://github.com/KouyaOkamoto/browser-jvm/pull/14)、[#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)）。

### 実装前のテストを、別のコミットに残さなかった（フェーズ2）

- **間違い：** [#19](https://github.com/KouyaOkamoto/browser-jvm/pull/19)は、テストと実装を1つのコミット（[`5d3f092`](https://github.com/KouyaOkamoto/browser-jvm/commit/5d3f092b29ebe5e32125ec3b4412bd284ab04ad8)）にまとめた。「先に失敗するテストを書く」という決まりを守ったことを、履歴では確かめられない。
- **気づいた仕組み：** この記録のために履歴を見直して気づいた。
- **直し方：** 履歴は書き換えない。次のPRから、失敗するテストを先にコミットする。

### この記録の最初の版が、実際より良く見えた（フェーズ2）

- **間違い：** Koyaさんがレビューを依頼するまでの時間（フェーズ0は約8時間30分）を「別セッションのレビュー待ち」に入れた。また、自分で決めた数え方に従わず、不具合4件（フェーズ0のレビュー2件、フェーズ2の手元2件）を数え落とした。「別に書く」とした設計と文書の誤りも書いていなかった。「良く見せるための調整をしない」という依頼に反する結果だった。
- **気づいた仕組み：** 別セッションのレビュー（[#20](https://github.com/KouyaOkamoto/browser-jvm/pull/20)）。GitHubの記録と1件ずつ照らし合わせて見つけた。
- **直し方：** 待ち時間を3つに分け、件数を25件から29件に直し、抜けていた誤りを書き足した。

### 本物と違うのに、「本物と同じ」と書いた（フェーズ2）

- **間違い：** `Class.forName` でクラスが見つからないとき、本物は `ClassLoader.loadClass` を呼ぶが、JVMが直接例外を投げる近道をした。例外の種類とメッセージだけを比べ、スタックトレースは比べないまま、[STATUS.md](STATUS.md)に「本物と同じ `ClassNotFoundException` になる」と書いた。
- **気づいた仕組み：** 別セッションのレビュー（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)）。
- **直し方：** 近道をやめ、本物と同じく `loadClass` を呼ぶようにした。19通りの名前で、スタックトレースまで比べるテストを先に書いた。

### シャットダウンフックを黙って飛ばした（フェーズ2）

- **間違い：** 登録はできるのに、終了するときに動かなかった。「黙って間違えない」という決まりに反する。同じ種類の間違いは、フェーズ1に続いて2回目。
- **気づいた仕組み：** AIがPRの説明に制限を書いていて気づいた（[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)、会話）。テストでは見つからなかった。
- **直し方：** 本物と同じ終了の手順を呼び、スレッドが要るフックは「未実装」で落とすようにした。

### 先に書いたテストを、実装中に書き換えた（フェーズ2）

- **間違い：** [#21](https://github.com/KouyaOkamoto/browser-jvm/pull/21)で1か所、[#22](https://github.com/KouyaOkamoto/browser-jvm/pull/22)で3か所、先に書いた自分のテストを直した。うち3か所は、フェーズ3以降の機能が要る確認を外したか、比べ方がもともと成り立たなかったもの。1か所は、本物でも毎回変わる値を表示していたもの。
- **気づいた仕組み：** 実装後の失敗で気づいた（会話）。
- **直し方：** 外した確認の1つは、「未実装で落ちる」ことを確かめるテストに移した。書き換えは、すべてPRの説明に書いた。

### ファイルの有無を、調べずに「ない」と答えた（フェーズ3）

- **間違い：** [#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)で、クラスパスの中にないファイルは「ない」と答えるようにした。作業ディレクトリを `/` と決めていたので、クラスパスが `.` だと、`/etc/passwd` のような実在するファイルも「ない」になった。「未実装で黙って `0` を返さない」という決まりに反する。Chromeのテストはいつもこの条件で動いていて、[#30](https://github.com/KouyaOkamoto/browser-jvm/pull/30)の108件は全部合格していた。
- **気づいた仕組み：** 別セッションのレビュー（[レビュー](https://github.com/KouyaOkamoto/browser-jvm/pull/30#pullrequestreview-6590352588)）。
- **直し方：** 本当の作業ディレクトリを使うようにし、クラスパスの4通りの書き方とChromeで「未実装」で落ちることを確かめるテストを足した（[`4d32ca6`](https://github.com/KouyaOkamoto/browser-jvm/commit/4d32ca68ad589a1fa38aa9e81dbb7b1182c7c2c2)）。

### 証拠にならない実行を、確認に使いそうになった（フェーズ3）

- **間違い：** ランダムテストを種が数値でない状態で動かした。別の場面では、Java 25ではなく、クラウドの標準のJava 21で動かした（会話）。
- **気づいた仕組み：** AI自身が出力を見て気づいた（会話）。
- **直し方：** 種を数値で渡し、Java 25で動かし直した（会話）。

## 不明なもの

- Koyaさんの確認に実際にかかった時間。レビューにかかった時間は、依頼から投稿までの時間として上限だけが分かる。
- 手元で失敗したテストの正確な回数。
- AIの利用量と費用。
