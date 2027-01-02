import java.util.*;

/** record、enum、sealedと、switchのパターンマッチ。どれもinvokedynamicを使う。 */
public class Bootstraps {
    record Point(int x, double y, String label, int[] data) {}
    record Empty() {}
    record Pair<A, B>(A first, B second) {
        Pair { if (first == null) throw new IllegalArgumentException("firstがnull"); }
    }
    enum Color { 赤, 青 { @Override String note() { return "冷たい"; } }, 緑; String note() { return "ふつう"; } }
    sealed interface Shape permits Circle, Rectangle, Unit {}
    record Circle(double radius) implements Shape {}
    record Rectangle(double width, double height) implements Shape {}
    enum Unit implements Shape { ONE }

    static String describe(Object value) {
        return switch (value) {
            case null -> "null";
            case Integer n when n > 10 -> "大きい整数 " + n;
            case Integer n -> "整数 " + n;
            case String s -> "文字列 " + s.length();
            case Pair(Integer a, Pair(var b, String c)) -> "入れ子 " + a + b + c;
            case Pair<?, ?> p -> "組 " + p;
            case Color c when c == Color.青 -> "青色 " + c.note();
            case Color c -> c.name();
            case int[] array -> "配列 " + array.length;
            default -> "その他 " + value.getClass().getName();
        };
    }
    static double area(Shape shape) {
        return switch (shape) {
            case Circle(double r) -> 3 * r * r;
            case Rectangle(var w, var h) -> w * h;
            case Unit.ONE -> 1;
        };
    }
    static int number(Color color) {
        return switch (color) { case 赤 -> 1; case 青 -> 2; case 緑 -> 3; };
    }
    static String word(String s) {
        return switch (s) { case "Aa", "BB" -> "衝突"; case "x" -> "x"; default -> "?"; };
    }

    public static void main(String[] args) {
        int[] data = {1};
        Point p = new Point(1, 2.5, "点", data);
        System.out.println(p.equals(new Point(1, 2.5, "点", data)) + " " + p.equals(new Point(1, 2.5, "点", new int[] {1})) + " " + p.equals(null));
        System.out.println(new Pair<>(1, "二").hashCode() + " " + new Empty().hashCode() + " " + new Empty());
        System.out.println(new Pair<>(new Pair<>(1, 2), null));
        System.out.println(new Pair<>(Double.NaN, -0.0).equals(new Pair<>(Double.NaN, 0.0)) + " " + new Circle(Double.NaN).equals(new Circle(Double.NaN)));
        Object[] values = {null, 5, 50, "あいう", new Pair<>(1, new Pair<>(2, "三")), new Pair<>(1, 2), Color.青, Color.緑, data, 1.5};
        for (Object each : values) System.out.println(describe(each));
        System.out.println(area(new Circle(2)) + " " + area(new Rectangle(2, 3)) + " " + area(Unit.ONE));
        for (Color c : Color.values()) System.out.print(number(c) + c.note() + " ");
        System.out.println(word("Aa") + word("BB") + word("x") + word("y"));
        EnumMap<Color, Integer> map = new EnumMap<>(Color.class);
        map.put(Color.緑, 1);
        map.put(Color.赤, 2);
        System.out.println(map + " " + Color.valueOf("青") + " " + EnumSet.complementOf(EnumSet.of(Color.赤)));
        try {
            new Pair<>(null, 1);
        } catch (IllegalArgumentException e) {
            System.out.println(e.getMessage());
        }
    }
}
