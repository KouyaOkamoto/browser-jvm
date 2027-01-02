public class Overflow {
    static int small(int n) {
        return small(n + 1) + 1;
    }

    // ローカル変数とスタックを多く使い、1段が大きいメソッド
    static double large(double a, long b, double c, long d, double e, long f, double g, long h) {
        double p = a * c, q = e * g, r = p - q;
        long s = b ^ d, t = f + h, u = s * t;
        return p + (q + (r + (s + (t + (u + large(g, u, a, t, p, s, q, b) * r) * q) * p) - u) - t) + s;
    }

    public static void main(String[] args) {
        TestOutput.print(1);
        TestOutput.print(small(0));
    }
}

class OverflowLarge {
    public static void main(String[] args) {
        TestOutput.print(Overflow.large(1, 2, 3, 4, 5, 6, 7, 8));
    }
}

class OverflowMutual {
    static int a(int n) {
        return b(n) + Other.c(n);
    }

    static int b(int n) {
        return Other.c(n) * 2;
    }

    static class Other {
        static int c(int n) {
            return a(n + 1) - 1;
        }
    }

    public static void main(String[] args) {
        TestOutput.print(a(0));
    }
}
