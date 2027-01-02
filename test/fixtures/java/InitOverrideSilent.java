public class InitOverrideSilent {
    static class Broken extends Error {
        @Override
        public void printStackTrace() {}
    }

    static class Worker extends Thread {
        @Override
        public void run() {
            throw new RuntimeException("worker");
        }
    }

    static {
        // mainとは別のスレッドの例外は記録できる。それだけで安心しないことを確かめる
        Thread worker = new Worker();
        worker.start();
        try {
            worker.join();
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
        if (true) throw new Broken();
    }

    public static void main(String[] args) {}
}
