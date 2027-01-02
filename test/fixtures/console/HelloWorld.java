public class HelloWorld {
    public static void main(String[] args) {
        System.out.println("Hello, 世界！ こんにちは 😀 é");
        System.out.println();
        System.out.println(true);
        System.out.println('あ');
        System.out.println(42);
        System.out.println(-1L);
        System.out.println(1.5f);
        System.out.println(Math.PI);
        System.out.println(new char[] {'日', '本'});
        System.out.println((Object) null);
        System.out.println(new StringBuilder("結合").append(1).append('x'));
        System.out.print("改行なし");
        System.out.print(1);
        System.out.println("\ud800は対にならない文字");
        System.out.println("長い行".repeat(5000));
        System.out.write(65);
        System.out.write('\n');
        System.out.flush();
        System.err.println("標準エラー");
    }
}
