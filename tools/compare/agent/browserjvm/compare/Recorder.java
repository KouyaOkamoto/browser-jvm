package browserjvm.compare;

import java.io.FileOutputStream;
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
import java.security.ProtectionDomain;
import java.util.IdentityHashMap;
import java.util.function.Consumer;

/**
 * 捕捉されなかった例外をファイルに記録するエージェント。
 *
 * JVMが捕捉されなかった例外を渡す2つのメソッドの先頭に、記録の呼び出しを足す。
 * exitとhaltの呼び出しも記録し、どちらの記録もない失敗を比較側で見つけられるようにする。
 * 例外ハンドラは設定しないので、利用者のハンドラの動きは変わらない。
 * ただし、getMessageは素のjavaより1回多く呼ばれ、このクラス自身もリソースとして見える。
 * 起動はjavaコマンドに任せるので、mainの探し方やクラス初期化の順序も変わらない。
 */
public final class Recorder {
    /** getCauseが新しい例外を作り続けるような場合に、記録を打ち切る数 */
    private static final int MAX_THROWABLES = 10_000;
    // メモリが足りないときでも書き残せるように、印とファイルは先に用意しておく
    private static final byte[] FAILED = mark("recordFailed");
    private static final byte[] MAIN_UNCAUGHT = mark("mainUncaught");
    private static final byte[] EXIT_REQUESTED = mark("exitRequested");
    private static final byte[] LAUNCHER_FAILED = mark("launcherFailed");
    private static FileOutputStream file;
    /** エージェントは、後でmainを呼ぶスレッドで起動される */
    private static Thread mainThread;

    private Recorder() {}

    private static byte[] mark(String type) {
        return ("\n{\"type\":\"" + type + "\"}\n").getBytes(StandardCharsets.US_ASCII);
    }

    public static void premain(String recordPath, Instrumentation instrumentation) throws Exception {
        mainThread = Thread.currentThread();
        file = new FileOutputStream(recordPath, true);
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
                if (type == Runtime.class) {
                    MethodTypeDesc noArguments = MethodTypeDesc.of(ConstantDescs.CD_void);
                    byte[] exit = insertAtStart(bytes, "exit", "(I)V", code -> code.invokestatic(RECORDER, "exiting", noArguments));
                    return insertAtStart(exit, "halt", "(I)V", code -> code.invokestatic(RECORDER, "exiting", noArguments));
                }
                return null;
            }
        };
        instrumentation.addTransformer(transformer, true);
        instrumentation.retransformClasses(Thread.class, Throwable.class, Runtime.class);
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
        try {
            // JVMが直接呼んだときだけ、スタックの一番下がprintStackTraceになる
            StackTraceElement[] stack = new Throwable().getStackTrace();
            if (!stack[stack.length - 1].getMethodName().equals("printStackTrace")) return;
        } catch (Throwable failure) {
            writeMark(FAILED);
            return;
        }
        record(Thread.currentThread(), thrown);
    }

    public static void exiting() {
        byte[] mark = EXIT_REQUESTED;
        try {
            // mainを呼ぶ前のjavaコマンドの失敗も、exitを呼んで終わる
            for (StackTraceElement frame : new Throwable().getStackTrace()) {
                if (frame.getClassName().equals("sun.launcher.LauncherHelper")) mark = LAUNCHER_FAILED;
            }
        } catch (Throwable failure) {
            mark = FAILED;
        }
        writeMark(mark);
    }

    private static synchronized void writeMark(byte[] mark) {
        try {
            file.write(mark);
        } catch (Throwable unwritable) {
            // 何も残らないので、比較側が記録の漏れとして扱う
        }
    }

    /** 記録の失敗でプログラムの動きを変えず、失敗したことを書き残す */
    private static synchronized void record(Thread thread, Throwable thrown) {
        try {
            StringBuilder out = new StringBuilder("{\"type\":\"uncaught\",\"thread\":");
            string(out, thread.getName());
            out.append(",\"throwable\":");
            chain(out, thrown, new IdentityHashMap<>());
            out.append("}\n");
            file.write(out.toString().getBytes(StandardCharsets.US_ASCII));
            if (thread == mainThread) file.write(MAIN_UNCAUGHT);
        } catch (Throwable failure) {
            try {
                file.write(FAILED);
            } catch (Throwable unwritable) {
                // 記録がないまま正常に終わると、誤って一致と判定される
                Runtime.getRuntime().halt(71);
            }
        }
    }

    /** 例外とその原因を順に並べる。一度書いた例外には印を付け、その先はたどらない */
    private static void chain(StringBuilder out, Throwable thrown, IdentityHashMap<Throwable, Boolean> seen) {
        out.append('[');
        String separator = "";
        for (Throwable t = thrown; t != null; t = t.getCause()) {
            out.append(separator);
            separator = ",";
            out.append("{\"class\":");
            string(out, t.getClass().getName());
            out.append(",\"message\":");
            string(out, t.getMessage());
            if (seen.put(t, true) != null) {
                out.append(",\"repeated\":true}");
                break;
            }
            if (seen.size() > MAX_THROWABLES) throw new IllegalStateException("例外が多すぎる");
            Throwable[] suppressed = t.getSuppressed();
            if (suppressed.length > 0) {
                out.append(",\"suppressed\":[");
                for (int i = 0; i < suppressed.length; i++) {
                    if (i > 0) out.append(',');
                    chain(out, suppressed[i], seen);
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
