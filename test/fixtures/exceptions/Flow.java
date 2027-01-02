/** throw、catch、finallyの流れ。 */
public class Flow {
    static class Mine extends Exception {
        final int code;

        Mine(int code) {
            super("mine");
            this.code = code;
        }
    }
    static class Child extends Mine {
        Child() { super(77); }
        @Override public String getMessage() { return "overridden"; }
    }
    static class Resource implements AutoCloseable {
        final int id;
        Resource(int id) { this.id = id; TestOutput.print(id); }
        public void close() throws Mine { TestOutput.print(-id); if (id == 3) throw new Mine(id); }
    }

    static int thrower(int x) throws Mine {
        if (x == 1) throw new Mine(x);
        if (x == 2) throw new Child();
        if (x == 3) throw new IllegalStateException("state");
        return 10 / x;
    }

    static int nested(int x) {
        int trace = 1;
        try {
            trace = trace * 10 + 1;
            try {
                trace = trace * 10 + thrower(x) % 7;
            } catch (Child e) {
                trace = trace * 10 + 2;
                throw new IllegalArgumentException("wrapped", e);
            } catch (Mine | ArithmeticException e) {
                trace = trace * 10 + 3;
            } finally {
                trace = trace * 10 + 4;
            }
            trace = trace * 10 + 5;
        } catch (IllegalArgumentException e) {
            trace = trace * 10 + 6;
            TestOutput.print(e.getCause().getMessage());
        } catch (RuntimeException e) {
            TestOutput.print(e.getMessage());
            trace = trace * 10 + 7;
        } finally {
            trace = trace * 10 + 8;
        }
        return trace;
    }

    @SuppressWarnings("finally")
    static int finallyWins(int x) {
        for (int i = 0; ; i++) {
            try {
                if (x == 0) return 1;
                if (x == 1) throw new RuntimeException();
                if (i == 5) break;
                continue;
            } finally {
                x += 2;
                if (x == 2 || x == 3) return x * 100;
            }
        }
        return x;
    }

    static long loop() {
        long sum = 0;
        int value = 0;
        outer:
        for (int i = 0; i < 20; i++) {
            value = i;
            try {
                for (int j = 3; ; j--) {
                    try {
                        value += i / j;
                        if (i == 7) continue outer;
                    } catch (ArithmeticException e) {
                        value += 1000;
                        if (i % 3 == 0) throw new IllegalStateException();
                        break;
                    } finally {
                        sum += value;
                    }
                }
            } catch (IllegalStateException e) {
                sum = sum * 3 + value;
            }
        }
        return sum;
    }

    /** 例外が起きるときに、計算の途中の値がスタックに残っている */
    static int pending(int x) {
        return x * 100 + tryDivide(x) + (x > 2 ? tryDivide(x - 3) : 5);
    }
    static int tryDivide(int x) {
        try { return 100 / x; } catch (ArithmeticException e) { return -1; }
    }

    static int depth;
    static void recurse() { depth++; recurse(); }

    static void resources() {
        try (Resource a = new Resource(1); Resource b = new Resource(3)) {
            throw new IllegalStateException("body");
        } catch (Exception e) {
            TestOutput.print(e.getMessage());
            TestOutput.print(e.getSuppressed().length);
            TestOutput.print(e.getSuppressed()[0].getMessage());
        }
    }

    static synchronized int locked(Object lock) {
        synchronized (lock) {
            synchronized (lock) { return 1; }
        }
    }

    public static void main(String[] args) throws Throwable {
        for (int i = 0; i < 6; i++) TestOutput.print(nested(i));
        for (int i = 0; i < 4; i++) TestOutput.print(finallyWins(i));
        TestOutput.print(loop());
        for (int i = 0; i < 5; i++) TestOutput.print(pending(i));
        for (int i = 0; i < 3; i++) {
            depth = 0;
            try {
                recurse();
            } catch (StackOverflowError e) {
                TestOutput.print(depth > 1000 ? 1 : 0);
                TestOutput.print(e.getMessage());
            }
        }
        resources();
        TestOutput.print(locked("x"));
        try { locked(null); } catch (NullPointerException e) { TestOutput.print(2); }
        Throwable self = new Child();
        try { throw self; } catch (Mine e) { TestOutput.print(e == self ? e.code : 0); }
        try { throw null; } catch (NullPointerException e) { TestOutput.print(3); }
        TestOutput.print("文字列と\u0000絵文字😀");
        TestOutput.print("same" == "same" ? 1 : 0);
    }
}
