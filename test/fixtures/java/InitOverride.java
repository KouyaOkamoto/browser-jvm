public class InitOverride {
    static class Broken extends Error {
        Broken() {
            super("o");
        }

        @Override
        public void printStackTrace() {
            super.printStackTrace();
        }
    }

    static {
        if (true) throw new Broken();
    }

    public static void main(String[] args) {}
}
