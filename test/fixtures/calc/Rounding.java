/** longからfloatへの変換は1回で丸める。doubleを経由して2回丸めると結果が変わる値を使う。 */
public class Rounding {
    public static void main(String[] args) {
        for (int shift = 54; shift < 63; shift++) {
            // floatのちょうど中間の値と、その前後
            long tie = (1L << shift) + (1L << (shift - 24));
            for (int i = -1; i <= 1; i++) {
                TestOutput.print((float) (tie + i));
                TestOutput.print((float) -(tie + i));
                TestOutput.print((float) (double) (tie + i));
            }
        }
    }
}
