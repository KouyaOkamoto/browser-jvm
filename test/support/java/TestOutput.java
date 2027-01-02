/** 本物のJavaで使う実装。浮動小数点数は、文字列への変換に左右されないようにビット列で出す。 */
public class TestOutput {
    public static void print(int value) {
        System.out.println("int " + value);
    }

    public static void print(long value) {
        System.out.println("long " + value);
    }

    public static void print(float value) {
        System.out.println("float " + Integer.toHexString(Float.floatToIntBits(value)));
    }

    public static void print(double value) {
        System.out.println("double " + Long.toHexString(Double.doubleToLongBits(value)));
    }

    /** 表示できるASCII以外は、UTF-16の番号で出す */
    public static void print(String value) {
        StringBuilder text = new StringBuilder();
        for (char c : String.valueOf(value).toCharArray()) {
            text.append(c >= ' ' && c <= '~' ? String.valueOf(c) : String.format("\\u%04x", (int) c));
        }
        System.out.println("string " + text);
    }
}
