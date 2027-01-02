/** テストの結果を出力する。自作JVMではtest/support/test-output.tsがnativeメソッドを実装する。 */
public class TestOutput {
    public static native void print(int value);
    public static native void print(long value);
    public static native void print(float value);
    public static native void print(double value);
    public static native void print(String value);
}
