/** 捕捉されなかった例外。スタックトレースの各行も比べる。 */
public class Uncaught {
    static class Node {
        int depth;
        Node(int depth) {
            this.depth = depth;
            if (depth == 0) Uncaught.fail("deep");
            new Node(depth - 1);
        }
    }
    static void fail(String message) {
        throw new IllegalStateException(message);
    }
    interface Caller { default void call() { new Node(2); } }
    static class Implementation implements Caller {}

    public static void main(String[] args) {
        TestOutput.print(1);
        int x = 5;
        for (int i = 0; i < 3; i++) {
            x += i;
            if (x == 8)
                new Implementation().call();
        }
    }
}
class UncaughtDivide {
    static int divide(int a, int b) {
        int c = a + b;
        return c
            / b;
    }
    public static void main(String[] args) { TestOutput.print(divide(1, 0)); }
}
class UncaughtCause {
    static void inner() { int[] a = {}; a[0]++; }
    static void outer() { try { inner(); } catch (RuntimeException e) { throw new RuntimeException("outer", e); } }
    public static void main(String[] args) { outer(); }
}
class UncaughtSuppressed {
    public static void main(String[] args) {
        Error e = new AssertionError("first", new Error());
        e.addSuppressed(new RuntimeException("second", e));
        throw e;
    }
}
class UncaughtInitializer {
    static int value = UncaughtDivide.divide(1, 0);
    public static void main(String[] args) { }
}
class UncaughtRethrown {
    static RuntimeException made() { return new RuntimeException("made"); }
    public static void main(String[] args) {
        try { throw made(); } catch (RuntimeException e) { e.fillInStackTrace(); throw e; }
    }
}
