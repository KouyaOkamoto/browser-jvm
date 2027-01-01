public class Hello {
    public static void main(String[] args) {
        System.out.println("こんにちは 🌏 " + String.join(",", args));
        System.err.println("標準エラーは比較しない");
    }
}
