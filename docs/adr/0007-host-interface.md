# ADR 0007: browser-containersとの接続口

- 状態：提案（Koyaさんの承認待ち）
- 日付：2027-01-02

## 決めること

このJVMを、ブラウザ版のコンテナ基盤[browser-containers](https://github.com/KouyaOkamoto/browser-containers)（以下「基盤」）に組み込むための接続口を決めます。調べたのは `dc45bb0` の版で、基盤は変更していません。

Koyaさんが決めた前提は次の3つです。

- 接続口は、基盤の `bridge.Native` にある18個のnativeメソッドを基準にする。同じ役割の仕組みを別に作らない。
- JVM本体は、Service WorkerやOPFSを直接呼ばない。単体で動かすための標準実装は、別パッケージにする。
- 1つのページで、複数のJVMを別々のWorkerで同時に動かせるようにする。

## 調べて分かったこと

### 今のつなぎ方

基盤は、CheerpJの3つの関数だけでJVMを使っています。Java側のつなぎは `bridge.jar` に入っています。

| 関数 | 使い方 |
| --- | --- |
| `cheerpjInit` | システムプロパティと、JavaScriptで書いた18個のnativeを渡す |
| `cheerpOSAddStringFile` | `bridge.jar` を `/str/` に置く |
| `cheerpjRunMain` | `bridge.Launcher` の `main` を呼ぶ。終了コードで解決するPromiseを返す |

18個のnativeは、どれもPromiseを返します。

| 役割 | メソッド |
| --- | --- |
| 指示と出力 | `command`、`done`、`environment`、`print` |
| HTTPを受ける | `listening`、`next`、`body`、`reply` |
| HTTPを送る | `fetch`、`fetchedStatus`、`fetchedHeaders`、`fetchedBody` |
| ファイル | `tree`、`changes`、`read`、`write`、`mkdir`、`remove` |

### HttpServerとHttpClientの差し替え（依頼の7）

| 対象 | 今の差し替え方 | JVMに必要なもの |
| --- | --- | --- |
| `HttpServer` | Java標準の差し替え口。プロパティ `com.sun.net.httpserver.HttpServerProvider` に `bridge.Provider` を指定する | プロパティ、名前からのクラスの生成、スレッド |
| `new URL("http://…")` | Java標準の差し替え口。`URL.setURLStreamHandlerFactory` | ラムダ |
| `HttpClient` | 標準の差し替え口がない。`AppLoader` が利用者のclassファイルの定数表を書き換え、`newHttpClient` と `newBuilder` の呼び出し先を `bridge.Client` に変える | 利用者のクラスローダーでのクラスの定義 |

**無改造で動くかどうか：**

- **本物のJava 25では動きます。** `bridge.jar` は無改造のまま、`Native` だけを調査用の代役に替えて動かしました。`HttpServer` でのGETとPOST、`HttpClient` の同期と非同期、`URL`、接続の失敗、環境変数、コンパイルエラーの行番号とメッセージを確かめました。`bridge.jar` はJava 21向けに作られていますが、問題になりませんでした。
- **今の自作JVMでは動きません。** `bridge.Launcher` の起動で、`javax.tools.ToolProvider` が見つからずに「未実装」で落ちます。フェーズ3と統合確認の機能がそろってから確かめます。
- JVM側に、HTTPのための特別な仕組みは要りません。

差し替えには、次の制限があります。どれも `bridge.jar` の作りによるもので、JVMを替えても変わりません。

- リフレクションで `HttpClient.newHttpClient` を呼ぶと、差し替わらない。
- 要求と応答の本文は、全部そろってから渡す。少しずつ送る応答（Server-Sent Events）やWebSocketは使えない。
- `HttpServer.stop` は何もしない。HTTPSのサーバーと `setAuthenticator` は使えない。

### 環境変数

環境変数を渡すnativeは、18個の中にあります（`environment`）。ただし、`bridge.Launcher` は受け取った値を `sun.misc.Unsafe` で `System.getenv` の中身に書き込みます。Java 25では動きますが、「将来の版で取り除く」という警告が出ます。

### 既存のJavaテスト

基盤の既存テストは、そのままではCheerpJとの比較に使えません。

| ファイル | 中身 | JVMを使うか |
| --- | --- | --- |
| `test/java.test.js` | 5件。4件は設定や名前の読み取り。1件は `HttpClient` の差し替えを、手元のJDKで動かす | 本物のJavaだけ |
| `test/java-browser.test.js` | 3件。Chromiumで、CheerpJの代役を使う | 使わない。`Main.java` の中身も `port: 8080 text: one` という印で、Javaのコードではない |

本物のCheerpJでは手動で確かめた、と基盤の `docs/prototype-notes.md` に書かれています。

## 決定（提案）

### 1. 起動の口

JVM本体が外に見せるのは、次の形だけにします。名前は仮のものです。

```ts
const jvm = await createJvm({
  library,       // 標準ライブラリのclassファイルの取り出し方
  natives,       // JavaScriptで実装したnative
  properties,    // システムプロパティ
  environment,   // System.getenv の中身
  files,         // 最初に置くファイル（bridge.jarなど）
  output,        // ファイル記述子1と2への書き込み
  input,         // System.in の読み取り
});
const exitCode = await jvm.run({ classPath, mainClass, args });
jvm.stop();
```

- `run` は、`java` コマンドを1回動かすことに当たります。`main` が返り、デーモンでないスレッドがすべて終わると、終了コードで解決します。
- `run` は、前の `run` が終われば、もう一度呼べます。静的フィールドは最初に戻り、ファイルは残ります。基盤が、終わった後に `bridge.Launcher` の `save` を動かすためです。

### 2. 18個で足りないもの

| 足りないもの | 提案 |
| --- | --- |
| 起動引数 | `run` の `args`。18個の側では、今のまま `command` の2つ目以降で渡せる |
| 終了コード | `run` の戻り値。`System.exit(n)` は `n`、`main` から例外が出たときは1。`done` は今のまま、成功か失敗かだけを伝える |
| 停止の要求 | `stop()`。本物のJavaがSIGTERMを受けたときと同じく、シャットダウンフックを動かして終了コード143で終わる。終わらなければ、基盤がWorkerごと止める |
| 環境変数 | 基盤では、今のまま `environment` のnativeを使う。`createJvm` の `environment` は、単体で動かすときのために用意する。基盤もこちらに移れば、`Unsafe` を使わずに済む |
| システムプロパティ | `properties` |
| 標準入力 | `input`。渡さなければ、`System.in` は最初から終わりに達している |
| 標準ライブラリの場所 | `library`。JVM本体は、取得の方法やキャッシュを決めない |

ファイルと通信には、新しい口を足しません。基盤のファイルとのやり取りは、18個だけを通します。

### 3. nativeの登録

- 名前は、JNIの規則と同じ `Java_bridge_Native_command` の形にします。引数は、1つ目が予約の値、続けてメソッドの引数です。今の `jvm.js` の18個を、書き換えずに登録できます。
- インスタンスメソッドは、2つ目に `this` を渡します。基準の18個はすべてstaticなので、これは基盤では使いません。
- 登録がないnativeをアプリのクラスが呼んだときは、本物と同じ `UnsatisfiedLinkError` を投げます。メッセージにメソッド名が入ります。`java.base` の未実装のnativeは、今のまま「未実装」で落とします。
- 特定のクラス名や `bridge` という名前だけに効く処理は、JVM本体に入れません。

値の変換は次のとおりです。18個に出てくる型は、すべて含みます。

| Java | JavaScript | 決まり |
| --- | --- | --- |
| `boolean` | `0`／`1` | 戻り値は `true`／`false` も受け取る |
| `int`、`short`、`byte`、`char`、`float`、`double` | number | 範囲に収まらない戻り値はエラー |
| `long` | bigint | |
| `String` | string か `null` | |
| `byte[]` | `Int8Array` | 中身を写して渡す。戻り値は `Uint8Array` も受け取る |
| `String[]` | 文字列の配列 | |
| `void` | なし | 戻り値は無視する |

これ以外の型を使うnativeは、呼んだときにメソッド名つきのエラーで落とします。戻り値の型が合わないときも同じです。黙って `null` や `0` に直しません。

### 4. Promiseを返すnative

- Promiseを返したら、JSPIで、呼び出したJavaスレッドのスタックだけを止めます。ほかのスレッドは動き続けます。フェーズ0の実験Bで、100本のスタックの切り替えを確かめています。
- 待つ間も、そのスレッドが持つロックは離しません。本物のnativeと同じです。
- `Thread.interrupt` では起きません。割り込みの印だけが付きます。これも本物と同じです。
- すべてのスレッドが待っているときは、イベントループに戻ります。メッセージやタイマーが届かなくなる問題（実験B）を避けるため、動けるスレッドがあるときも、一定の時間ごとに戻ります。

失敗（例外か、Promiseの拒否）は、呼び出したスレッドでJavaの例外になります。

- 何も指定がなければ `java.lang.RuntimeException`。メッセージは、JavaScriptのエラーのメッセージにする。
- エラーに `javaClass`（例：`"java/io/IOException"`）が付いていれば、その例外を投げる。

### 5. ファイル

- JVM本体は、メモリ上のファイルシステムを1つ持ちます。`java.io` と `java.nio.file` は、これだけを読み書きします。
- 中身はJVMごとに別です。保存はしません。基盤のファイルと同じ中身に保つ仕事は、今のまま `bridge.Mirror` が18個のnativeで行います。
- CheerpJと違い、どこにでも書けて、`user.dir` も変えられるようにします。今の `/files` への写し方も、そのまま動きます。
- CheerpJでは必要だったIndexedDBの名前の変更（`isolateStorage`）は、自作JVMでは要りません。

### 6. パッケージの分け方

| パッケージ | 中身 | 使ってよいもの |
| --- | --- | --- |
| JVM本体 | 変換、実行、native、メモリ上のファイルシステム | WebAssembly、タイマー、時刻、乱数 |
| 標準実装（別パッケージ） | 18個のnativeの実装、OPFSへの保存、Service Worker、標準ライブラリの取得 | ブラウザの機能すべて |
| 開発用の道具 | 比較、計測、Nodeでの入口 | Nodeの機能 |

- 標準実装はJVM本体を使いますが、逆はありません。本体のコードに `navigator`、`caches`、`indexedDB`、`serviceWorker`、`fetch` が出てこないことを、CIで確かめます。
- 標準実装も同じ18個を実装します。Java側のつなぎ（`bridge`）をどう共有するかは、下の「決めてほしいこと」に書きます。

### 7. 複数のJVM

- 1つのWorkerにつきJVMを1つ置きます。JVM同士で共有する状態は持ちません。
- JVM本体は、`globalThis` を書き換えません。保存領域の名前も使いません。
- `module` のWorkerと、今の基盤が使う `module` でないWorkerの、どちらでも動くようにします。`SharedArrayBuffer` は使わないので、クロスオリジン分離は要りません。
- 変換済みの標準ライブラリ（`WebAssembly.Module`）は、Workerの間で渡せます。共有してメモリと起動時間を減らすのは、フェーズ5で計測してから決めます。

### 8. クラスの読み込み直し

今の作りのままでは、古いクラスが残り続けます。次の3つを変えます。

- **クラスの見分け方：** クラスを、名前だけでなく「クラスローダーと名前」の組で管理する。
- **弱い参照：** [ADR 0006](0006-boot-and-unsafe.md)では、弱い参照の参照先を消えないようにした。本物と同じく消えるように、JavaScriptの `WeakRef` と `FinalizationRegistry` で作り直す。実験Dで、使えることは確かめている。
- **JVMの中の表：** 変換したモジュール、`Class` のオブジェクト、フィールドの番号などを、クラスローダーにひもづける。クラスローダーが使われなくなれば、まとめて消えるようにする。

**確かめ方：** 無改造の `bridge.Launcher` で、同じ名前のクラスを100回読み込み直します。20回ごとにGCを行い、生き残った古いクラスローダーの数と、メモリの量を記録します。同じ手順を本物のJava 25で試すと、残った数は0か1で、ヒープは3.1MB前後（1回だけ4.2MB）のまま増えませんでした。

- 合格の条件の案：古いクラスローダーが2つ以上残らない。100回目のメモリが、20回目より10%を超えて増えない。
- 前のプログラムのスレッドが動き続けていれば、そのクラスは本物でも消えません。テストでは、スレッドが終わるプログラムを使います。

### 9. javac

- 無改造の `jdk.compiler` を、`javax.tools` から動かします。エラーの行番号とメッセージは、`javac` 自身が作るものがそのまま出ます。
- `javac` は、標準ライブラリのclassファイルを `jrt:/` というファイルシステムから読みます。JDKのコードには、1つにまとめたファイルの代わりに `modules` ディレクトリを読む道があります。メモリ上のファイルシステムに、`library` の中身をこの形で見せる方法を、フェーズ3で試します。動くことは未確認です。
- 配布サイズが増えます。つなぎに要る5つのモジュールは次のとおりです（classファイルをモジュールごとにBrotliで圧縮）。これらがさらに使うモジュール（`jdk.zipfs` など）は測っていません。

| モジュール | クラスの数 | そのまま (MB) | Brotli (MB) |
| --- | --- | --- | --- |
| `java.base`（`module-info` を含む） | 7,429 | 29.73 | 6.48 |
| `jdk.compiler` | 1,597 | 8.53 | 1.73 |
| `java.net.http` | 353 | 1.64 | 0.41 |
| `jdk.httpserver` | 89 | 0.29 | 0.08 |
| `java.compiler` | 157 | 0.24 | 0.04 |
| `jdk.unsupported` | 13 | 0.05 | 0.01 |

## 統合確認のやり方（提案）

1. **つなぎ方：** 基盤の代役のテストと同じ場所に、自作JVMを差し込みます。テストのときだけ、CheerpJの配布元への要求を横取りし、上の3つの関数を自作JVMで実装した小さなファイルを返します。基盤は変更せずに済みます。このファイルはテスト用で、JVM本体には入れません。
2. **テスト：** `test/java-browser.test.js` の3件と同じ場面を、本物のJavaのプログラムで書き直します。このリポジトリに置きます。基盤の `examples/java-api` も使います。
3. **比べる相手：** CheerpJと自作JVMの両方で動かします。CheerpJはJava 21、自作JVMはJava 25なので、版による違いと区別するために、本物のJava 25の結果も並べます。
4. **記録：** 結果、時間、違いの理由を表に残します。CheerpJと結果が違っても、本物のJava 25と一致していれば合格とします。

CheerpJは公開されている使い方だけで動かし、配布コードは調べません。

## 基盤への変更の提案

統合確認には、どれも要りません。本番で自作JVMを使うときに必要になります。**まだ何も変更していません。**

| 場所 | 内容 | 必要か |
| --- | --- | --- |
| `images/java/runtime.json`、`src/java/runtime.js` | どのJVMを使うかを書けるようにする。今は `cheerpj` の版が必須 | 切り替えるときに必要 |
| `src/java/jvm.js` | CheerpJを読み込む部分を分け、自作JVMなら `createJvm` と `run` を呼ぶ。18個のnativeは変えない | 切り替えるときに必要 |
| `src/java/cli.js` | 「Built with CheerpJ」の表示を、CheerpJを使うときだけにする | 切り替えるときに必要 |
| `bridge/Launcher.java` | 環境変数を `Unsafe` で書き込むのをやめ、`createJvm` の `environment` で渡す | 任意 |

## Koyaさんに決めてほしいこと

1. **「既存のJavaテスト」の読み替え。** 上のとおり、既存のテストはJVMを動かしていません。同じ場面を本物のJavaプログラムで書き直したものを比べる、という形でよいですか。
2. **CheerpJへの接続と利用条件。** 開発に使っているクラウドの環境からは、`cjrtnc.leaningtech.com` に接続できません。許可が要ります。自作JVMとの比較に使ってよいかも、利用条件の原文で確かめる必要があります（未確認）。
3. **`bridge.jar` の扱い。** browser-containersには、ライセンスのファイルがありません。テストのときに決まった版を取得して使うだけにし、このリポジトリには入れない案です。標準実装でも使うなら、ライセンスを決めたうえで共有の方法を選ぶ必要があります。
4. **メモリの合格の条件。** 「2つ以上残らない」と「10%以内」は、こちらで考えた値です。

## 捨てた案

- **JVMのファイル操作を、直接18個のnativeにつなぐ。** 写す手間はなくなりますが、`bridge.Mirror` と同じ役割の仕組みが2つになります。ファイルを1回調べるたびにWorkerの外まで往復するので、遅くもなります。
- **CheerpJの3つの関数と同じ名前を、JVM本体の正式な口にする。** 基盤の変更は減りますが、`globalThis` に関数を置くことになります。停止や標準入力もありません。テスト用の小さなファイルにとどめます。
- **`HttpClient` の差し替え口を、JVM本体に作る。** 特定のクラス名だけに効く分岐になります。今の方法で動くので要りません。
- **読み込み直しのたびに、Workerごと作り直す。** メモリは確実に戻りますが、保存のたびに起動を待つことになります。クラスの解放がうまくいかないときの逃げ道として残します。

## 影響

- メモリ上のファイルシステムを、フェーズ4から統合確認に早めます。`bridge.Mirror` と `javac` が使うためです。
- ADR 0006の「弱い参照」の決定を、統合確認で置き換えます。
- フェーズ4で作るソケットは、この接続口を変えずに足します。
