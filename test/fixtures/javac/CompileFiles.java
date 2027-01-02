import java.io.File;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaFileObject;
import javax.tools.ToolProvider;

/** ファイルのソースをjavacでコンパイルし、クラスパスのディレクトリに書いたclassを、そのまま動かす */
public class CompileFiles {
    public static void main(String[] args) throws Exception {
        Path sources = Files.createTempDirectory("sources");
        // 空のクラスパスは、作業ディレクトリを表す
        String last = System.getProperty("java.class.path").replaceAll(".*:", "");
        Path output = Path.of(last.isEmpty() ? "." : last);
        Files.createDirectories(sources.resolve("made/inner"));
        Path main = Files.writeString(sources.resolve("made/Main.java"), """
            package made;
            import made.inner.Greeting;
            public class Main {
                public static void main(String[] args) {
                    Greeting greeting = new Greeting("世界");
                    Runnable run = () -> System.out.println(greeting + " " + Main.class.getPackageName());
                    run.run();
                    throw new IllegalStateException("作ったclassの例外");
                }
            }
            """);
        Path greeting = Files.writeString(sources.resolve("made/inner/Greeting.java"), """
            package made.inner;
            public record Greeting(String name) {
                @Override public String toString() { return "こんにちは、" + name; }
            }
            """);
        try {
            System.out.println(Class.forName("made.Main"));
        } catch (ClassNotFoundException e) {
            System.out.println(e);
        }

        // 道具として呼ぶ。もう1つのソースは、-sourcepathから見つかる
        var log = new StringWriter();
        var javac = java.util.spi.ToolProvider.findFirst("javac").orElseThrow();
        int code = javac.run(new PrintWriter(log), new PrintWriter(log), "-proc:none", "-encoding", "UTF-8", "-d", output.toString(),
            "-sourcepath", sources.toString(), main.toString());
        System.out.println(code + log.toString());
        try (var paths = Files.walk(output.resolve("made"))) {
            System.out.println(paths.map(each -> output.relativize(each).toString()).sorted().toList());
        }
        try {
            Class.forName("made.Main").getMethod("main", String[].class).invoke(null, (Object) new String[0]);
        } catch (java.lang.reflect.InvocationTargetException e) {
            System.out.println(e.getCause() + " " + e.getCause().getStackTrace()[0]);
        }

        // クラスパスのclassを使うソースと、エラーのあるソース
        Path uses = Files.writeString(sources.resolve("Uses.java"), """
            public class Uses {
                String text = new made.inner.Greeting("x").name();
                int number = new made.inner.Greeting("x").name();
            }
            """);
        var compiler = ToolProvider.getSystemJavaCompiler();
        var diagnostics = new DiagnosticCollector<JavaFileObject>();
        try (var files = compiler.getStandardFileManager(diagnostics, Locale.ROOT, null)) {
            System.out.println(compiler.getTask(null, files, diagnostics, List.of("-proc:none", "-d", output.toString(), "-cp", output.toString()), null,
                files.getJavaFileObjects(uses)).call());
        }
        for (var each : diagnostics.getDiagnostics()) {
            System.out.println(new File(each.getSource().getName()).getName() + " " + each.getLineNumber() + " " + each.getMessage(Locale.ROOT));
        }

        var all = new ArrayList<Path>();
        for (Path root : new Path[] {sources, output.resolve("made")}) try (var paths = Files.walk(root)) { all.addAll(paths.toList()); }
        for (Path each : all.reversed()) Files.delete(each);
    }
}
