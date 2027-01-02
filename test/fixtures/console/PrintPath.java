import java.io.IOException;
import java.io.OutputStream;
import java.io.PrintStream;

/** printlnの文字が、どのメソッドを通って出力先に届くかを表示する */
public class PrintPath {
    public static void main(String[] args) {
        PrintStream original = System.out;
        System.setOut(new PrintStream(new OutputStream() {
            @Override
            public void write(int value) throws IOException {
                throw new IOException("1バイトの書き込みは来ない");
            }

            @Override
            public void write(byte[] bytes, int from, int count) {
                original.println("書き込み " + count);
                for (StackTraceElement frame : new Throwable().getStackTrace()) original.println(frame);
            }
        }, true));
        System.out.println("こんにちは");
    }
}
