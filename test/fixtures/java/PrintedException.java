public class PrintedException {
    public static void main(String[] args) {
        System.err.print("Exception in thread \"main\" ");
        new RuntimeException("捕捉済み").printStackTrace();
        System.exit(1);
    }
}
