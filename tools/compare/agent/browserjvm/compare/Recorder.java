package browserjvm.compare;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.classfile.ClassFile;
import java.lang.classfile.ClassTransform;
import java.lang.classfile.CodeBuilder;
import java.lang.classfile.CodeElement;
import java.lang.classfile.CodeTransform;
import java.lang.constant.ClassDesc;
import java.lang.constant.ConstantDescs;
import java.lang.constant.MethodTypeDesc;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.ProtectionDomain;
import java.util.function.Consumer;

/**
 * 捕捉されなかった例外をファイルに記録するエージェント。
 *
 * JVMが捕捉されなかった例外を渡す2つのメソッドの先頭に、記録の呼び出しを足す。
 * 例外ハンドラは設定しないので、プログラムから見える状態は変わらない。
 * 起動はjavaコマンドに任せるので、mainの探し方やクラス初期化の順序も変わらない。
 */
public final class Recorder {
    private static final int MAX_DEPTH = 50;
    private static Path path;

    private Recorder() {}

    public static void premain(String recordPath, Instrumentation instrumentation) throws Exception {
        path = Path.of(recordPath);
        ClassFileTransformer transformer = new ClassFileTransformer() {
            @Override
            public byte[] transform(ClassLoader loader, String name, Class<?> type, ProtectionDomain domain, byte[] bytes) {
                if (type == Thread.class) {
                    // 通常はここを通る。利用者のハンドラより先に呼ばれる
                    return insertAtStart(bytes, "dispatchUncaughtException", "(Ljava/lang/Throwable;)V", code -> code
                        .aload(0)
                        .aload(1)
                        .invokestatic(RECORDER, "dispatched", MethodTypeDesc.ofDescriptor("(Ljava/lang/Thread;Ljava/lang/Throwable;)V")));
                }
                if (type == Throwable.class) {
                    // mainを呼ぶ前の失敗は、JVMがこれを直接呼んで表示する
                    return insertAtStart(bytes, "printStackTrace", "()V", code -> code
                        .aload(0)
                        .invokestatic(RECORDER, "printed", MethodTypeDesc.of(ConstantDescs.CD_void, ConstantDescs.CD_Throwable)));
                }
                return null;
            }
        };
        instrumentation.addTransformer(transformer, true);
        instrumentation.retransformClasses(Thread.class, Throwable.class);
        instrumentation.removeTransformer(transformer);
    }

    private static final ClassDesc RECORDER = ClassDesc.of("browserjvm.compare.Recorder");

    private static byte[] insertAtStart(byte[] bytes, String name, String descriptor, Consumer<CodeBuilder> inserted) {
        ClassFile classFile = ClassFile.of();
        CodeTransform transform = new CodeTransform() {
            @Override
            public void atStart(CodeBuilder builder) {
                inserted.accept(builder);
            }

            @Override
            public void accept(CodeBuilder builder, CodeElement element) {
                builder.with(element);
            }
        };
        return classFile.transformClass(classFile.parse(bytes), ClassTransform.transformingMethodBodies(
            method -> method.methodName().equalsString(name) && method.methodType().equalsString(descriptor), transform));
    }

    public static void dispatched(Thread thread, Throwable thrown) {
        record(thread, thrown);
    }

    public static void printed(Throwable thrown) {
        // JVMから直接呼ばれたときだけ、スタックはこのメソッドとprintStackTraceの2段になる
        if (new Throwable().getStackTrace().length == 2) record(Thread.currentThread(), thrown);
    }

    private static synchronized void record(Thread thread, Throwable thrown) {
        StringBuilder out = new StringBuilder("{\"type\":\"uncaught\",\"thread\":");
        string(out, thread.getName());
        out.append(",\"throwable\":");
        chain(out, thrown, 0);
        out.append("}\n");
        try {
            Files.writeString(path, out, StandardCharsets.US_ASCII, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** 例外とその原因を順に並べる。循環していても止まるように、深さに上限を置く */
    private static void chain(StringBuilder out, Throwable thrown, int depth) {
        out.append('[');
        for (Throwable t = thrown; t != null && depth < MAX_DEPTH; t = t.getCause(), depth++) {
            if (t != thrown) out.append(',');
            out.append("{\"class\":");
            string(out, t.getClass().getName());
            out.append(",\"message\":");
            string(out, t.getMessage());
            Throwable[] suppressed = t.getSuppressed();
            if (suppressed.length > 0) {
                out.append(",\"suppressed\":[");
                for (int i = 0; i < suppressed.length; i++) {
                    if (i > 0) out.append(',');
                    chain(out, suppressed[i], depth + 1);
                }
                out.append(']');
            }
            out.append('}');
        }
        out.append(']');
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
