import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Stringと、その周りのクラス。文字列の連結は、invokedynamicを使わない形でコンパイルする。 */
public class Strings {
    static void print(boolean value) { TestOutput.print(value ? 1 : 0); }
    static void print(String value) { TestOutput.print(value); }
    static void print(int value) { TestOutput.print(value); }

    static final String[] SAMPLES = {
        "", "a", "Hello, World", "  spaces\t\n", "日本語の文字列", "é mixed ß", "\ud83d\ude00 絵文字", "aaaaabaaaaab", "\u3000全角\u3000",
    };

    public static void main(String[] args) throws Exception {
        for (String s : SAMPLES) {
            print(s.length());
            print(s.hashCode());
            print(s.isBlank());
            print(s.toUpperCase(Locale.ROOT));
            print(s.toLowerCase(Locale.ROOT));
            print(s.trim());
            print(s.strip());
            print(s.repeat(3));
            print(s.replace('a', '語'));
            print(s.replace("aab", "<日>"));
            print(s.codePointCount(0, s.length()));
            print(new StringBuilder(s).reverse().toString());
            byte[] utf8 = s.getBytes(StandardCharsets.UTF_8);
            print(utf8.length);
            print(new String(utf8, StandardCharsets.UTF_8).equals(s));
            print(new String(s.getBytes(StandardCharsets.UTF_16BE), StandardCharsets.UTF_16BE).equals(s));
            print(new String(s.getBytes(StandardCharsets.ISO_8859_1), StandardCharsets.ISO_8859_1));
            for (String t : SAMPLES) {
                print(Integer.signum(s.compareTo(t)));
                print(s.indexOf(t));
                print(s.lastIndexOf(t));
                print(s.startsWith(t));
                print(s.equalsIgnoreCase(t));
            }
        }
        search();
        build();
        numbers();
        identity();
        failures();
    }

    static void search() {
        String s = "one,two,,日本,three";
        for (String part : s.split(",")) print(part);
        print(s.split(",", 2)[1]);
        print(s.substring(4, 7) + s.charAt(9) + s.contains("日本"));
        print(s.indexOf('本') + ":" + s.indexOf(',', 4) + ":" + s.lastIndexOf(','));
        print(String.join("/", "a", "い", "c"));
        print("a\r\nb".endsWith("b") + " " + "abc".regionMatches(true, 1, "XBCY", 1, 2));
    }

    static void build() {
        StringBuilder b = new StringBuilder();
        b.append(1).append('x').append(2L).append(true).append((Object) null).append(1.5).append(-0.0f).append(new char[] {'c', '文'});
        b.insert(3, "挿入").deleteCharAt(0).setCharAt(1, 'Z');
        b.replace(2, 4, "----").delete(0, 1);
        print(b.toString());
        print(b.length());
        StringBuffer buffer = new StringBuffer("synchronized");
        for (int i = 0; i < 40; i++) buffer.append(i);
        print(buffer.toString());
    }

    static void numbers() {
        long[] longs = {0, 1, -1, 10, 99, -100, 123456789, Integer.MIN_VALUE, Integer.MAX_VALUE, Long.MIN_VALUE, Long.MAX_VALUE};
        for (long n : longs) {
            print(Long.toString(n) + " " + (int) n + " " + Long.toHexString(n) + " " + Long.toString(n, 36) + " " + Integer.toBinaryString((int) n));
            TestOutput.print(Long.parseLong(Long.toString(n)));
        }
        double[] doubles = {
            0, -0.0, 1, 0.1, 1.0 / 3, 100, 1e7, 1.2345678e-5, 123456789012345680.0, Double.MIN_VALUE, Double.MAX_VALUE,
            Double.NaN, Double.NEGATIVE_INFINITY, 2e-3, 9007199254740993.0,
        };
        for (double d : doubles) {
            print(Double.toString(d) + " " + (float) d);
            TestOutput.print(Double.parseDouble(Double.toString(d)));
            TestOutput.print(Float.parseFloat(Float.toString((float) d)));
        }
        print(Integer.valueOf(127) == Integer.valueOf(127));
        print(Integer.parseInt("-7f", 16));
        print(Character.getNumericValue('九') + " " + Character.isLetter('字') + Character.isDigit('٣') + Character.isWhitespace('\u3000'));
    }

    static void identity() {
        String built = new StringBuilder("inter").append("ned 文字").toString();
        print(built == "interned 文字");
        print(built.intern() == "interned 文字");
        print("interned 文字".equals(built));
        print(String.valueOf(new char[] {'a', 'b'}).intern() == "ab");
    }

    static void failures() {
        try {
            "abc".substring(2, 1);
        } catch (StringIndexOutOfBoundsException e) {
            print(e.getMessage());
        }
        try {
            "文字".charAt(5);
        } catch (StringIndexOutOfBoundsException e) {
            print(e.getMessage());
        }
        try {
            Integer.parseInt("12x");
        } catch (NumberFormatException e) {
            print(e.toString());
        }
        try {
            "a".repeat(-1);
        } catch (IllegalArgumentException e) {
            print(e.getMessage());
        }
    }
}
