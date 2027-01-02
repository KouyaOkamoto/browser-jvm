public class CircularException {
    public static void main(String[] args) {
        RuntimeException e = new RuntimeException("e");
        for (int i = 0; i < 2; i++) e.addSuppressed(new RuntimeException("s" + i, e));
        throw e;
    }
}
