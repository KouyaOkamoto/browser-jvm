public class ControlFlow {
    static int loops(int n) {
        int sum = 0;
        for (int i = 0; i < n; i++) {
            if (i % 3 == 0) continue;
            int j = i;
            while (true) {
                sum += j;
                if (j-- <= 0) break;
                if (sum > 100_000) return sum;
            }
            int k = i;
            do {
                sum ^= k;
            } while ((k >>= 1) != 0 && sum-- > 0);
        }
        return sum;
    }

    static int labeled(int n) {
        int count = 0;
        outer:
        for (int i = 0; i < n; i++) {
            for (int j = 0; j < n; j++) {
                if (j == i) continue outer;
                if (i * j > n * 3) break outer;
                block: {
                    if ((i + j) % 2 == 0) break block;
                    count += 10;
                }
                count++;
            }
        }
        return count;
    }

    static int dense(int x) {
        int r = 0;
        switch (x) {
            case -1: r += 1;
            case 0: r += 2; break;
            case 1: r += 4;
            case 2: return r + 8;
            case 4: r += 16;
            default: r += 32;
        }
        return r;
    }

    static long sparse(int x) {
        switch (x) {
            case Integer.MIN_VALUE: return 1;
            case -1000: return 2;
            case 0: return 3L << 40;
            case 99999: return 4;
            case Integer.MAX_VALUE: return 5;
        }
        return -1;
    }

    static double arrow(int x) {
        return switch (x) {
            case 1, 2, 3 -> x * 1.5;
            case 4 -> {
                double d = 0;
                for (int i = 0; i < x; i++) d += i / 2.0;
                yield d;
            }
            default -> -x;
        };
    }

    // 式の途中で分岐し、オペランドスタックに値を残したまま合流する
    static long mixed(int a, long b, double c, boolean d) {
        return a + (d ? b : a > 3 ? (long) c : -b) * (c > 1 && a < 10 || d ? 3 : 5) + (long) (c * (a == 0 ? 2f : b));
    }

    static boolean logic(boolean a, boolean b, boolean c) {
        return a && (b || !c) ^ (a | b & c);
    }

    static int fibonacci(int n) {
        return n < 2 ? n : fibonacci(n - 1) + fibonacci(n - 2);
    }

    static int ackermann(int m, int n) {
        return m == 0 ? n + 1 : n == 0 ? ackermann(m - 1, 1) : ackermann(m - 1, ackermann(m, n - 1));
    }

    static boolean even(int n) {
        return n == 0 || odd(n - 1);
    }

    static boolean odd(int n) {
        return n != 0 && even(n - 1);
    }

    static long depth(int n, long a, double b) {
        return n == 0 ? a : depth(n - 1, a + n, b * 0.5) + (b > 1 ? 1 : 0);
    }

    static int increments(int x) {
        int y = x++ + ++x;
        y += x-- - --x;
        y <<= 3;
        y >>>= 1;
        y /= 3;
        y += 100_000;
        y -= 100_000;
        short s = (short) y;
        s += 40_000;
        byte b = (byte) s;
        b >>>= 1;
        char c = (char) b;
        c--;
        return y + s + b + c;
    }

    static long compound(long x) {
        long y = (x += 3) * (x -= 5);
        y ^= x++;
        return y + --x;
    }

    public static void main(String[] args) {
        TestOutput.print(loops(50));
        TestOutput.print(labeled(12));
        for (int i = -3; i < 7; i++) {
            TestOutput.print(dense(i));
            TestOutput.print(arrow(i));
            TestOutput.print(increments(i * 12345));
            TestOutput.print(compound(i * 1234567890123L));
            TestOutput.print(mixed(i, i * 7L, i / 2.0, i % 2 == 0));
            TestOutput.print(sparse(i));
        }
        TestOutput.print(sparse(Integer.MIN_VALUE));
        TestOutput.print(sparse(Integer.MAX_VALUE));
        TestOutput.print(sparse(-1000));
        TestOutput.print(sparse(99999));
        for (int i = 0; i < 8; i++) TestOutput.print(logic((i & 1) != 0, (i & 2) != 0, (i & 4) != 0) ? 1 : 0);
        TestOutput.print(fibonacci(20));
        TestOutput.print(ackermann(2, 9));
        TestOutput.print(even(1001) ? 1 : 0);
        TestOutput.print(depth(3000, 1, 1e300));
        TestOutput.print(Helper.collatz(27));
        TestOutput.print(Helper.Nested.gcd(1071, 462));
        TestOutput.print(Child.inherited(5));
    }
}

class Helper {
    static int collatz(long n) {
        int steps = 0;
        while (n != 1) {
            n = (n & 1) == 0 ? n / 2 : 3 * n + 1;
            steps++;
        }
        return steps;
    }

    interface Nested {
        static long gcd(long a, long b) {
            return b == 0 ? a : gcd(b, a % b);
        }
    }

    static int inherited(int x) {
        return x * 11;
    }
}

class Child extends Helper {}
