/** すべての要素の型の配列と、多次元配列。 */
public class Arrays {
    static int[] filled(int length) {
        int[] a = new int[length];
        for (int i = 0; i < a.length; i++) a[i] = i * i;
        return a;
    }

    public static void main(String[] args) {
        TestOutput.print(args.length);
        byte[] b = {1, -2, (byte) 200};
        short[] s = {1, -2, (short) 40000};
        char[] c = {1, 'あ', (char) -1};
        boolean[] z = {true, false, true};
        long[] l = {1, Long.MIN_VALUE, 3};
        float[] f = {1, -0f, Float.NaN};
        double[] d = {1, -0.0, Double.MIN_VALUE};
        for (int i = 0; i < 3; i++) {
            TestOutput.print(b[i]);
            TestOutput.print(s[i]);
            TestOutput.print(c[i]);
            TestOutput.print(z[i] ? 1 : 0);
            TestOutput.print(l[i]);
            TestOutput.print(f[i]);
            TestOutput.print(d[i]);
        }
        b[0] += 127;
        c[0] -= 2;
        l[2] <<= 40;
        TestOutput.print(b[0]++);
        TestOutput.print(b[0]);
        TestOutput.print(c[0]);
        TestOutput.print(l[2]);

        int[][][] deep = new int[2][3][];
        TestOutput.print(deep[1][2] == null ? 1 : 0);
        deep[1][2] = filled(5);
        TestOutput.print(deep[1][2][4]);
        long[][] grid = new long[3][4];
        grid[2][3] = 9;
        long sum = 0;
        for (long[] row : grid) for (long value : row) sum += value + 1;
        TestOutput.print(sum);
        TestOutput.print(new int[0][5].length);

        int[] original = filled(4);
        int[] copy = original.clone();
        copy[3] = 100;
        TestOutput.print(original[3]);
        TestOutput.print(copy[3]);
        Object[] objects = new Integer[2][].clone();
        TestOutput.print(objects.length);
    }
}
