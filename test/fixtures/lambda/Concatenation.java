/** invokedynamicによる文字列の連結。 */
public class Concatenation {
    static int calls;
    static int next() { return ++calls; }
    static class Named { @Override public String toString() { return null; } }

    public static void main(String[] args) {
        byte b = -1; short h = -300; char c = '漢'; int i = Integer.MIN_VALUE; long l = Long.MAX_VALUE;
        float f = 1.1f; double d = 1e300; boolean z = true; Object none = null; String empty = "";
        System.out.println("" + b + h + c + i + l + f + d + z + none + empty);
        System.out.println(b + "|" + h + "|" + c + "|" + i + "|" + l + "|" + f + "|" + d + "|" + z + "|" + none + "|" + new Named());
        System.out.println("\1特別\2な文字" + next() + "\1" + next() + "\2");
        System.out.println(Float.NaN + " " + -0.0 + " " + Double.NEGATIVE_INFINITY + c);
        String s = "積む";
        for (int k = 0; k < 5; k++) s += k + next();
        System.out.println(s);
        String same = "a" + empty;
        System.out.println(same.equals("a") + " " + (("" + same) == same));
        // 1つの命令で扱える200個を超える
        System.out.println("0" + i + 1 + b + 2 + l + 3 + c + 4 + z + 5 + i + 6 + i + 7 + i + 8 + i + 9 + i + 10 + i + 11 + i + 12 + i + 13 + i + 14 + i
            + 15 + i + 16 + i + 17 + i + 18 + i + 19 + i + 20 + i + 21 + i + 22 + i + 23 + i + 24 + i + 25 + i + 26 + i + 27 + i + 28 + i + 29 + i);
        char[] chars = {'x'};
        int[] index = {0};
        System.out.println("" + chars[index[0]++] + index[0]);
    }
}
