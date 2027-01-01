public class ThreadUncaught {
    public static void main(String[] args) throws Exception {
        Thread thread = new Thread(() -> { throw new RuntimeException("worker"); }, "worker-1");
        thread.start();
        thread.join();
        System.out.println("main continues");
    }
}
