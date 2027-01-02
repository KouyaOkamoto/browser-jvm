public class ShutdownHook {
    public static void main(String[] args) {
        Runtime.getRuntime().addShutdownHook(new Thread() {
            public void run() { System.out.println("終了処理"); }
        });
        System.out.println("mainの終わり");
    }
}
