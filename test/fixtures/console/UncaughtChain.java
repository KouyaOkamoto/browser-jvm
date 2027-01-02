public class UncaughtChain {
    static void fail() {
        try {
            Object text = "文字";
            System.out.println((Integer) text);
        } catch (ClassCastException e) {
            IllegalStateException wrapped = new IllegalStateException("包んだ例外", e);
            wrapped.addSuppressed(new RuntimeException("抑制"));
            throw wrapped;
        }
    }

    public static void main(String[] args) {
        System.out.println("始まり");
        fail();
    }
}
