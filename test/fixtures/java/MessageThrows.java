public class MessageThrows {
    static class Broken extends RuntimeException {
        @Override
        public String getMessage() {
            throw new IllegalStateException("getMessageの失敗");
        }
    }

    public static void main(String[] args) {
        Thread.setDefaultUncaughtExceptionHandler((thread, thrown) ->
            System.out.println("handler " + thrown.getClass().getName()));
        throw new Broken();
    }
}
