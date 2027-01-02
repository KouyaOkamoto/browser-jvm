public class Uncaught {
    public static void main(String[] args) {
        System.out.println("before");
        throw new IllegalStateException("1行目\n2行目 \"引用\"", new ArithmeticException());
    }
}
