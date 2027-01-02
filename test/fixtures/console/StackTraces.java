import java.util.ArrayList;
import java.util.List;

public class StackTraces {
    interface Step { void run(); }

    static class Problem extends RuntimeException {
        Problem(String message, Throwable cause) { super(message, cause); }
    }

    static class Quiet extends Exception {
        Quiet() { super("トレースなし", null, true, false); }
    }

    static void divide(int by) { System.out.println(1 / by); }

    static void wrap() {
        try {
            divide(0);
        } catch (ArithmeticException e) {
            throw new Problem("包んだ例外", e);
        }
    }

    static void describe(Throwable e) {
        for (StackTraceElement frame : e.getStackTrace()) {
            System.out.println(frame);
            System.out.println("  " + frame.getClassName() + " " + frame.getMethodName() + " " + frame.getFileName() + " " + frame.getLineNumber());
            System.out.println("  " + frame.isNativeMethod() + " " + frame.getModuleName() + " " + frame.getModuleVersion() + " " + frame.getClassLoaderName());
        }
    }

    static int depth(int n) { return n == 0 ? new Throwable().getStackTrace().length : depth(n - 1); }

    public static void main(String[] args) {
        Step[] steps = {
            new Step() { public void run() { wrap(); } },
            new Step() { public void run() { new ArrayList<Integer>().get(3); } },
            new Step() { public void run() { List.of(1).add(2); } },
            new Step() { public void run() { "abc".substring(5); } },
            new Step() { public void run() { Integer.parseInt("数字ではない"); } },
            new Step() { public void run() { System.arraycopy(new int[1], 0, new int[1], 0, 2); } },
            new Step() { public void run() { ((Object) "x").equals(((String) null).length()); } },
        };
        for (Step step : steps) {
            try {
                step.run();
            } catch (RuntimeException e) {
                describe(e);
                e.printStackTrace(System.out);
                e.printStackTrace();
            }
        }
        Exception outer = new Exception("外側");
        outer.addSuppressed(new Problem("抑制", new Quiet()));
        outer.addSuppressed(outer.getSuppressed()[0]);
        outer.printStackTrace(System.out);
        new Quiet().printStackTrace(System.out);
        Exception replaced = new Exception("差し替え");
        replaced.setStackTrace(new StackTraceElement[] {new StackTraceElement("a.B", "c", "B.java", 7), new StackTraceElement("a.B", "d", null, -2)});
        replaced.printStackTrace(System.out);
        System.out.println(depth(10) + " " + depth(2000));

        Class<?>[] types = {StackTraces.class, StackTraces[].class, int[].class, int.class, String.class};
        for (Class<?> type : types) {
            System.out.println(type + " " + type.getModule().isNamed() + type.getModule().getName() + " " + type.getPackageName() + " "
                + (type.getClassLoader() == ClassLoader.getSystemClassLoader()) + " " + (type.getClassLoader() == null));
        }
        System.out.println(ClassLoader.getSystemClassLoader().getName() + " " + ClassLoader.getSystemClassLoader().getParent().getName());
        System.out.println(Thread.currentThread() + " " + (Thread.currentThread().getContextClassLoader() == ClassLoader.getSystemClassLoader()));
    }
}
