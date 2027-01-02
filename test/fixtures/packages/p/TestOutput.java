package p;

/** 既定のパッケージのクラスは名前つきのパッケージから使えないので、結果を1つの数にまとめて外へ渡す。 */
public class TestOutput {
    public static long digest = 17;

    static void take(int value) {
        digest = digest * 1_000_003 + value;
    }
}
