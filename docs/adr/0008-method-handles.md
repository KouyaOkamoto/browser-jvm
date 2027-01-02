# ADR 0008: メソッドハンドルとinvokedynamic

- 状態：採用
- 日付：2027-01-02

## 決めること

ラムダ、文字列の連結、record、switchのパターンマッチは、どれも `invokedynamic` 命令を使います。この命令が頼る `java.lang.invoke` を、どこまで `java.base` のコードに任せ、どこからをJVMで作るかを決めます。

## 決定

- **`java.lang.invoke` のJavaコードは無改造で使う：** 呼び出しの組み立ては `java.base` が行い、中継用のクラスもその場で作ります。JVMは次の4つだけを用意します。特定のラムダやライブラリのための近道は作りません。
- **呼び出しの結び付け：** `invokedynamic` は命令ごとに1回、`MethodHandle.invoke`、`invokeExact` と `VarHandle` の呼び出しは定数ごとに1回、`MethodHandleNatives` の `linkCallSite` か `linkMethod` を呼びます。返ってきたメソッドと追加の引数を覚え、次からはWasmの中で直接呼びます。結び付けが `LinkageError`（ブートストラップメソッドの例外を包む `BootstrapMethodError` を含む）で失敗したら、次からは、同じクラスとメッセージの例外を作り直して投げます。ほかの例外なら、次も結び付けをやり直します。どちらも本物で確かめた動きです。
- **組み込みの呼び出し：** `MethodHandle.invokeBasic` と `linkToStatic`、`linkToSpecial`、`linkToVirtual`、`linkToInterface` は、Wasmの命令に直接変換します。参照型はWasmではすべて同じ型なので、関数の型は基本型の並びだけで決まり、`call_ref` で呼べます。JavaScriptを挟まないので、JSPIによる中断もできます。
- **呼び出し先の持ち方：** `java.base` の `ResolvedMethodName` は、JVMが呼び出し先を隠して持つためのクラスです。このオブジェクトのヘッダのうち、ロックの場所に、呼び出し先の関数と仮想メソッドの番号を入れます。このオブジェクトはロックに使われません。
- **隠しクラス：** `ClassLoader.defineClass0` で受け取ったclassファイルを、その場で変換します。クラスの名前には、JVMの中だけで重ならない `元の名前.0x番号` を付けます。`.` はclassファイルの中の名前には使えない文字なので、ふつうのクラスとは重なりません。Javaからは `元の名前/0x番号` に見えます。
- **スタックトレース：** `java.base` が `@Hidden` を付けたメソッドは、トレースに出しません。隠しクラスのメソッドも同じです。
- **ふつうのクラスの定義：** `java.lang.reflect.Proxy` などが実行中に作るクラスは、`ClassLoader.defineClass1` で受け取ります。今は、ブートストラップとアプリのクラスローダーだけに定義できます。

## 影響

- 最初のラムダを作るときに、`java.base` の多くのクラスを読み込みます。同じ形の2つ目からは速くなります。手元のNodeで5回ずつ動かした中央値は、`println` だけのプログラムが約1.7秒、ラムダを1つ使うと約2.5秒、文字列の連結を1つ使うと約2.3秒です。
- 隠しクラス1つにつき、Wasmのモジュールが1つできます。隠しクラスは、使われなくなってもメモリに残ります。消し方は、クラスローダーを作るときに決めます。
- `MethodHandles.Lookup` が見るアクセス権は、`java.base` のコードが調べる分だけが効きます。

## 採らなかった案

- `LambdaMetafactory` や `StringConcatFactory` を、JavaScriptで作り直す案。速くできますが、本物との違いが生まれやすく、利用者が書いたブートストラップメソッドには使えません。
- メソッドハンドルをJavaScriptの関数で呼ぶ案。間にJavaScriptが入り、中断できなくなります。
