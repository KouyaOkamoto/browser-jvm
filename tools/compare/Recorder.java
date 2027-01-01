import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

/**
 * 捕捉されなかった例外をファイルに記録するエージェント。
 * 起動はjavaコマンドに任せるので、mainの探し方やクラス初期化の順序は変わらない。
 */
public final class Recorder {
    public static void premain(String recordPath) {
        Path path = Path.of(recordPath);
        Thread.setDefaultUncaughtExceptionHandler((thread, thrown) -> {
            write(path, thread, thrown);
            System.err.print("Exception in thread \"" + thread.getName() + "\" ");
            thrown.printStackTrace();
        });
    }

    private static synchronized void write(Path path, Thread thread, Throwable thrown) {
        StringBuilder out = new StringBuilder("{\"type\":\"uncaught\",\"thread\":");
        string(out, thread.getName());
        out.append(",\"throwable\":[");
        int depth = 0;
        // 原因が循環していても止まるように、深さに上限を置く
        for (Throwable t = thrown; t != null && depth < 50; t = t.getCause(), depth++) {
            if (depth > 0) out.append(',');
            out.append("{\"class\":");
            string(out, t.getClass().getName());
            out.append(",\"message\":");
            string(out, t.getMessage());
            out.append('}');
        }
        out.append("]}\n");
        try {
            Files.writeString(path, out, StandardCharsets.US_ASCII, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    private static void string(StringBuilder out, String value) {
        if (value == null) {
            out.append("null");
            return;
        }
        out.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c >= ' ' && c < 0x7f && c != '"' && c != '\\') out.append(c);
            else out.append(String.format("\\u%04x", (int) c));
        }
        out.append('"');
    }
}
