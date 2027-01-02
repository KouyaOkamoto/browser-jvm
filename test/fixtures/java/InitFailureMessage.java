public class InitFailureMessage {
    static final int VALUE = fail();

    static int fail() {
        throw new IllegalStateException("1行目\nCaused by: java.lang.Error: 偽物");
    }

    public static void main(String[] args) {}
}
