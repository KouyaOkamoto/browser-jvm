/** 初期化に失敗したクラス。 */
public class InitializationErrors {
    static class Broken { static int value = 1 / (InitializationErrors.zero); static void touch() {} }
    static class BrokenError { static int value = raise(); static int raise() { throw new AssertionError("in clinit"); } }
    static class Derived extends Broken { static { TestOutput.print(99); } }
    static int zero = 0;

    static void show(Throwable e) {
        TestOutput.print(e instanceof ExceptionInInitializerError ? 1 : e instanceof NoClassDefFoundError ? 2 : 3);
        TestOutput.print(e.getMessage());
        Throwable cause = e.getCause();
        TestOutput.print(cause == null ? "no cause" : cause.getMessage());
    }

    public static void main(String[] args) {
        try { TestOutput.print(Broken.value); } catch (Throwable e) { show(e); }
        try { Broken.touch(); } catch (Throwable e) { show(e); }
        try { new Broken(); } catch (Throwable e) { show(e); }
        try { new Derived(); } catch (Throwable e) { show(e); }
        try { new Derived(); } catch (Throwable e) { show(e); }
        try { TestOutput.print(BrokenError.value); } catch (Throwable e) { show(e); }
        try { TestOutput.print(BrokenError.value); } catch (Throwable e) { show(e); }
    }
}
