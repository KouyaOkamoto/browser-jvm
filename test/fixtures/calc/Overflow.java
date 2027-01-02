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

/** 何度も呼んで、エンジンが最適化した後にスタックを使い切る。 */
class OverflowHot {
    static int many(int n) {
        int a = n, b = n + 1, c = n + 2, d = n + 3, e = n + 4, f = n + 5, g = n + 6, h = n + 7;
        int i = n + 8, j = n + 9, k = n + 10, l = n + 11, m = n + 12, o = n + 13, p = n + 14, q = n + 15;
        if (n == 0) return 0;
        int z = many(n - 1);
        return a + b + c + d + e + f + g + h + i + j + k + l + m + o + p + q + z;
    }

    public static void main(String[] args) {
        int sum = 0;
        for (int i = 0; i < 100_000; i++) sum += many(100);
        TestOutput.print(sum);
        TestOutput.print(many(-1));
    }
}
