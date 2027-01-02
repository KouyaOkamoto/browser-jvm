import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.lang.reflect.InvocationTargetException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 多くのプログラムのmainを順に呼び、標準出力と終わり方を書き出す。
 * 引数: クラス名を1行ずつ書いたファイル、結果のファイル
 */
public class RunAll {
    public static void main(String[] args) throws Exception {
        try (PrintStream out = new PrintStream(Files.newOutputStream(Path.of(args[1])), false, StandardCharsets.UTF_8)) {
            for (String name : Files.readAllLines(Path.of(args[0]))) {
                ByteArrayOutputStream captured = new ByteArrayOutputStream();
                System.setOut(new PrintStream(captured, false, StandardCharsets.UTF_8));
                String end = "return";
                try {
                    Class.forName(name).getMethod("main", String[].class).invoke(null, (Object) new String[0]);
                } catch (InvocationTargetException e) {
                    end = e.getCause().toString();
                }
                System.out.flush();
                out.print(captured.toString(StandardCharsets.UTF_8));
                out.print("end " + end + "\n");
            }
        }
    }
}
