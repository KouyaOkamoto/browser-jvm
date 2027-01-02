import java.util.concurrent.CountDownLatch;

public class ManyUncaught {
    public static void main(String[] args) {
        CountDownLatch start = new CountDownLatch(1);
        for (int i = 0; i < 8; i++) {
            int id = i;
            new Thread(() -> {
                try {
                    start.await();
                } catch (InterruptedException e) {
                    return;
                }
                throw new RuntimeException("worker " + id);
            }, "worker-" + id).start();
        }
        start.countDown();
    }
}
