public class UncaughtHandler {
    public static void main(String[] args) {
        Thread.currentThread().setUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            public void uncaughtException(Thread thread, Throwable e) {
                System.out.println("ハンドラ: " + thread.getName() + " " + e);
            }
        });
        throw new IllegalArgumentException("自分で扱う");
    }
}
