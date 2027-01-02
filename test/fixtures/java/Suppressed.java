public class Suppressed {
    public static void main(String[] args) {
        RuntimeException thrown = new RuntimeException("本体");
        thrown.addSuppressed(new IllegalStateException("抑制", new ArithmeticException("原因")));
        throw thrown;
    }
}
