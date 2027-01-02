import java.io.Serializable;
import java.util.*;
import java.util.function.*;

/** ラムダとメソッド参照。 */
public class Lambdas {
    interface Mixed { String apply(int i, long l, float f, double d, String s, byte b, char c, boolean z); }
    interface Joiner { String join(String... parts); }
    interface Shape { double area(); default String describe() { return "面積は" + area(); } }

    final int base;
    Lambdas(int base) { this.base = base; }
    int add(int x) { return base + x; }
    private int secret(int x) { return base * x; }
    IntUnaryOperator capturesThis() { return x -> secret(x) + add(x); }
    static String mixed(int i, long l, float f, double d, String s, byte b, char c, boolean z) {
        return i + "," + l + "," + f + "," + d + "," + s + "," + b + "," + c + "," + z;
    }
    static <T, R> List<R> map(List<T> list, Function<? super T, ? extends R> f) {
        List<R> result = new ArrayList<>();
        for (T each : list) result.add(f.apply(each));
        return result;
    }
    static class Parent { String name() { return "親"; } }
    static class Child extends Parent {
        @Override String name() { return "子"; }
        Supplier<String> parentName() { return super::name; }
    }

    static void fail(String message) { throw new IllegalStateException(message); }

    public static void main(String[] args) {
        Runnable action = () -> System.out.println("動いた");
        action.run();

        int i = 7; long l = 1L << 40; double d = 0.1; String s = "外の値";
        Supplier<String> captures = () -> i + s + l + d;
        System.out.println(captures.get());

        Mixed reference = Lambdas::mixed;
        System.out.println(reference.apply(1, 2, 3.5f, 4.25, "五", (byte) -6, '七', true));
        System.out.println(new Lambdas(10).capturesThis().applyAsInt(3));

        System.out.println(map(List.of("a", "bb", "ccc"), String::length));
        System.out.println(map(List.of(1, 2, 3), Integer::toBinaryString));
        System.out.println(map(List.of("x", "y"), "先頭"::concat));
        System.out.println(map(List.of(1, 2), Lambdas::new).size());
        IntFunction<int[][]> makeArray = int[][]::new;
        System.out.println(makeArray.apply(4).length);
        Joiner joiner = parts -> String.join("-", parts);
        System.out.println(joiner.join("1", "2", "3"));
        Function<Object, String> format = Objects::toString;
        System.out.println(format.apply(null));
        System.out.println(new Child().parentName().get());

        // 戻り値と引数の変換
        ToLongFunction<Integer> widen = Integer::intValue;
        Function<Integer, Integer> box = Math::abs;
        Supplier<Object> covariant = ArrayList<String>::new;
        IntPredicate even = x -> x % 2 == 0;
        System.out.println(widen.applyAsLong(5) + " " + box.apply(-9) + " " + covariant.get() + " " + even.negate().test(4));

        Function<Integer, Function<Integer, Integer>> curried = a -> b -> a * b;
        System.out.println(curried.apply(6).apply(7));
        System.out.println(box.andThen(x -> x + 1).compose((String t) -> t.length()).apply("abcd"));

        Shape square = () -> 2.0 * 2.0;
        System.out.println(square.describe());

        Runnable marked = null;
        Object both = (Runnable & Serializable) () -> {};
        System.out.println(marked + " " + (both instanceof Runnable) + " " + (both instanceof Serializable));

        // 何も捕まえないラムダは、同じ命令なら同じオブジェクトになる
        Object[] seen = new Object[2];
        for (int k = 0; k < 2; k++) { Supplier<Integer> one = () -> 1; seen[k] = one; }
        System.out.println(seen[0] == seen[1]);
        Class<?> type = seen[0].getClass();
        System.out.println(type.isHidden() + " " + type.isSynthetic() + " " + type.getSimpleName().startsWith("Lambdas$$Lambda/0x")
            + " " + type.getName().startsWith("Lambdas$$Lambda/0x") + " " + type.getPackageName().isEmpty());

        List<String> words = new ArrayList<>(List.of("みかん", "りんご", "ぶどう", "かき"));
        words.sort(Comparator.comparing(String::length).thenComparing(Comparator.reverseOrder()));
        System.out.println(words);
        Map<String, Integer> counts = new TreeMap<>();
        for (String w : "a b a c b a".split(" ")) counts.merge(w, 1, Integer::sum);
        counts.computeIfAbsent("z", String::length);
        counts.forEach((k, v) -> System.out.print(k + "=" + v + ";"));
        System.out.println();

        int[] numbers = new java.util.Random(1).ints(100).toArray();
        Arrays.sort(numbers);
        System.out.println(numbers[0] + " " + numbers[99]);

        try {
            map(List.of("中の例外"), x -> { fail(x); return 0; });
        } catch (IllegalStateException e) {
            // ラムダのために作られたクラスは、本物でもトレースに出ない
            for (StackTraceElement each : e.getStackTrace()) {
                System.out.println(each);
                if (each.getMethodName().equals("main")) break;
            }
        }
        try {
            Supplier<String> broken = ((String) null)::trim;
        } catch (NullPointerException e) {
            System.out.println(e.getMessage());
        }
        ((Consumer<String>) Lambdas::fail).accept("捕捉しない");
    }
}
