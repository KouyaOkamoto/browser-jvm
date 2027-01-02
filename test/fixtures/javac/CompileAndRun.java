import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.lang.invoke.MethodHandles;
import java.net.URI;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import javax.tools.DiagnosticCollector;
import javax.tools.FileObject;
import javax.tools.ForwardingJavaFileManager;
import javax.tools.JavaFileManager;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardLocation;
import javax.tools.ToolProvider;

/** メモリの中のソースをjavacでコンパイルし、できたclassをそのまま動かす。ファイルは使わない */
public class CompileAndRun {
    static final String GOOD = """
        import java.util.*;
        import java.util.stream.*;

        public class Shapes {
            sealed interface Shape permits Circle, Box {}
            record Circle(double radius) implements Shape {}
            record Box(int width, int height) implements Shape {}
            enum Size { SMALL, LARGE }

            static String describe(Shape shape) {
                return switch (shape) {
                    case Circle(var radius) when radius > 10 -> "大きな円";
                    case Circle c -> "円" + c.radius();
                    case Box(int width, int height) -> "箱" + width * height;
                };
            }

            public static void main(String[] args) {
                var shapes = List.of(new Circle(1.5), new Circle(20), new Box(3, 4));
                System.out.println(shapes.stream().map(Shapes::describe).collect(Collectors.joining("、")));
                Map<Size, Integer> counts = new EnumMap<>(Size.class);
                for (Shape shape : shapes) counts.merge(shape instanceof Box ? Size.SMALL : Size.LARGE, 1, Integer::sum);
                System.out.println(counts + " " + String.format("%05.1f", 3.14159));
                try {
                    Object text = "文字";
                    System.out.println((Integer) text);
                } catch (ClassCastException e) {
                    System.out.println(e.getClass() + " " + e.getStackTrace()[0].getLineNumber());
                }
            }
        }
        """;
    static final String BAD = """
        import java.util.List;
        class Bad {
            int number = "文字";
            sealed interface S permits A {}
            record A() implements S {}
            List<String> list = List.of(1);
            int missing() { }
            void call() { unknown(); new Thread().stop(1) }
        }
        """;
    static final String WARNING = """
        import java.util.*;
        class Old {
            List raw = new ArrayList();
            void add() { raw.add(1); new Integer(3); }
        }
        """;

    static class Source extends SimpleJavaFileObject {
        final String text;
        Source(String name, String text) {
            super(URI.create("string:///" + name + ".java"), Kind.SOURCE);
            this.text = text;
        }
        @Override public CharSequence getCharContent(boolean ignoreEncodingErrors) { return text; }
    }

    static class Output extends SimpleJavaFileObject {
        final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        Output(String name) { super(URI.create("memory:///" + name + ".class"), Kind.CLASS); }
        @Override public OutputStream openOutputStream() { return bytes; }
    }

    /** できたclassをメモリに置く。クラスパスは空とする */
    static class Memory extends ForwardingJavaFileManager<JavaFileManager> {
        final Map<String, Output> outputs = new TreeMap<>();
        Memory(JavaFileManager parent) { super(parent); }
        @Override public ClassLoader getClassLoader(Location location) { return null; }
        @Override public Iterable<JavaFileObject> list(Location location, String packageName, Set<JavaFileObject.Kind> kinds, boolean recurse) throws IOException {
            return location == StandardLocation.CLASS_PATH ? List.of() : super.list(location, packageName, kinds, recurse);
        }
        @Override public JavaFileObject getJavaFileForOutput(Location location, String className, JavaFileObject.Kind kind, FileObject sibling) {
            return outputs.computeIfAbsent(className, Output::new);
        }
    }

    static Map<String, Output> compile(String name, String text, String... options) throws Exception {
        var compiler = ToolProvider.getSystemJavaCompiler();
        var diagnostics = new DiagnosticCollector<JavaFileObject>();
        var memory = new Memory(compiler.getStandardFileManager(diagnostics, Locale.ROOT, null));
        boolean isOk = compiler.getTask(null, memory, diagnostics, List.of(options), null, List.of(new Source(name, text))).call();
        System.out.println(name + ": " + isOk);
        for (var each : diagnostics.getDiagnostics()) {
            System.out.println(each.getKind() + " " + each.getLineNumber() + ":" + each.getColumnNumber() + " " + each.getCode() + " " + each.getMessage(Locale.ROOT));
        }
        return memory.outputs;
    }

    public static void main(String[] args) throws Exception {
        compile("Bad", BAD, "-proc:none");
        compile("Bad", BAD.replace("stop(1) }", "stop(1); }"), "-proc:none");
        compile("Old", WARNING, "-proc:none", "-Xlint:all");
        var outputs = compile("Shapes", GOOD, "-g", "-parameters");
        // 中身が1バイトでも違えば、ここで分かる
        outputs.forEach((name, output) -> System.out.println(name + " " + output.bytes.size() + " " + HexFormat.of().withUpperCase().formatHex(output.bytes.toByteArray())));

        // 使われるクラスから先に定義する
        Class<?> shapes = null;
        for (String name : new String[] {"Shapes$Shape", "Shapes$Circle", "Shapes$Box", "Shapes$Size", "Shapes$1", "Shapes"}) {
            Output output = outputs.remove(name);
            if (output != null) shapes = MethodHandles.lookup().defineClass(output.bytes.toByteArray());
        }
        System.out.println("残り: " + outputs.keySet());
        shapes.getMethod("main", String[].class).invoke(null, (Object) new String[0]);
    }
}
