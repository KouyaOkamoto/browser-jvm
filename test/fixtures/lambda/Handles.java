import java.lang.invoke.*;
import static java.lang.invoke.MethodType.methodType;
import java.util.*;

/** メソッドハンドルとVarHandle。 */
public class Handles {
    static int count;
    volatile long wide = 1;
    private String name = "最初";
    final int[] numbers = {1, 2, 3};

    Handles() {}
    Handles(String name) { this.name = name; }
    static String join(String a, int b) { return a + b; }
    static long sum(int a, long b, double c) { return a + b + (long) c; }
    private String greet(String who) { return name + "と" + who; }
    static String many(Object... all) { return Arrays.toString(all); }
    static String handle(ArithmeticException e, int x) { return "捕まえた " + e.getMessage() + " " + x; }
    static String divide(int x) { return "商 " + 10 / x; }
    static boolean positive(int x) { return x > 0; }
    static String yes(int x) { return "正 " + x; }
    static String no(int x) { return "負か0 " + x; }

    interface Check { void run() throws Throwable; }
    static void report(String title, Check check) {
        try {
            check.run();
            System.out.println(title + ": 例外なし");
        } catch (Throwable e) {
            System.out.println(title + ": " + e);
            if (e.getCause() != null) System.out.println("  原因 " + e.getCause());
        }
    }

    public static void main(String[] args) throws Throwable {
        MethodHandles.Lookup lookup = MethodHandles.lookup();
        MethodHandle join = lookup.findStatic(Handles.class, "join", methodType(String.class, String.class, int.class));
        System.out.println((String) join.invokeExact("数", 1));
        System.out.println(join.invoke("数", (Integer) 2));
        System.out.println(join.invokeWithArguments("数", 3));
        System.out.println(join);
        MethodHandle sum = lookup.findStatic(Handles.class, "sum", methodType(long.class, int.class, long.class, double.class));
        System.out.println((long) sum.invokeExact(1, 2L, 3.9) + " " + (double) sum.invoke((short) 1, 2, 3f));

        Handles object = new Handles();
        MethodHandle greet = lookup.findVirtual(Handles.class, "greet", methodType(String.class, String.class));
        System.out.println((String) greet.invokeExact(object, "誰か"));
        System.out.println((String) greet.bindTo(object).invokeExact("束縛"));
        MethodHandle make = lookup.findConstructor(Handles.class, methodType(void.class, String.class));
        System.out.println(((Handles) make.invokeExact("作った")).name);
        MethodHandle size = lookup.findVirtual(List.class, "size", methodType(int.class));
        System.out.println((int) size.invokeExact(List.of(1, 2)) + " " + (int) size.invoke(new ArrayList<>(List.of(1))));
        MethodHandle text = lookup.findVirtual(Object.class, "toString", methodType(String.class));
        System.out.println((String) text.invoke(List.of("上書き")) + (String) text.invoke((Object) 5));
        MethodHandle interfaceText = lookup.findVirtual(CharSequence.class, "toString", methodType(String.class));
        System.out.println((String) interfaceText.invoke((CharSequence) new StringBuilder("列")));
        MethodHandle many = lookup.findStatic(Handles.class, "many", methodType(String.class, Object[].class));
        System.out.println((String) many.invoke(1, "二", 3.0) + (String) many.invoke() + many.isVarargsCollector());

        MethodHandle getter = lookup.findGetter(Handles.class, "name", String.class);
        lookup.findSetter(Handles.class, "name", String.class).invokeExact(object, "変えた");
        System.out.println((String) getter.invokeExact(object));
        lookup.findStaticSetter(Handles.class, "count", int.class).invokeExact(41);
        System.out.println(count + (int) lookup.findStaticGetter(Handles.class, "count", int.class).invokeExact());

        MethodHandle guard = MethodHandles.guardWithTest(
            lookup.findStatic(Handles.class, "positive", methodType(boolean.class, int.class)),
            lookup.findStatic(Handles.class, "yes", methodType(String.class, int.class)),
            lookup.findStatic(Handles.class, "no", methodType(String.class, int.class)));
        System.out.println((String) guard.invokeExact(3) + (String) guard.invokeExact(-3));
        MethodHandle safe = MethodHandles.catchException(
            lookup.findStatic(Handles.class, "divide", methodType(String.class, int.class)), ArithmeticException.class,
            lookup.findStatic(Handles.class, "handle", methodType(String.class, ArithmeticException.class, int.class)));
        System.out.println((String) safe.invokeExact(5) + (String) safe.invokeExact(0));
        System.out.println((String) MethodHandles.insertArguments(join, 1, 9).invokeExact("入れた"));
        System.out.println((String) MethodHandles.dropArguments(join, 0, long.class).invokeExact(1L, "捨てた", 8));
        System.out.println((String) MethodHandles.permuteArguments(join, methodType(String.class, int.class, String.class), 1, 0).invokeExact(7, "逆"));
        MethodHandle upper = lookup.findVirtual(String.class, "toUpperCase", methodType(String.class));
        System.out.println((String) MethodHandles.filterReturnValue(join, upper).invokeExact("abc", 6));

        VarHandle wide = lookup.findVarHandle(Handles.class, "wide", long.class);
        System.out.println(wide.compareAndSet(object, 1L, 5L) + " " + wide.compareAndSet(object, 1L, 6L) + " " + (long) wide.getAndAdd(object, 10L)
            + " " + (long) wide.getVolatile(object));
        VarHandle elements = MethodHandles.arrayElementVarHandle(int[].class);
        elements.set(object.numbers, 1, 20);
        System.out.println((int) elements.getAndAdd(object.numbers, 1, 5) + " " + object.numbers[1]);
        VarHandle counter = lookup.findStaticVarHandle(Handles.class, "count", int.class);
        counter.setRelease(3);
        System.out.println((int) counter.getAcquire() + " " + count);

        report("型が違う", () -> { Object r = join.invokeExact("数", 1); });
        report("変換できない", () -> join.invoke("数", "文字"));
        report("キャスト", () -> join.invoke((Object) 1, 1));
        report("引数の数", () -> join.invokeWithArguments("数"));
        report("null", () -> greet.invoke((Handles) null, "x"));
        report("中の例外", () -> lookup.findStatic(Integer.class, "parseInt", methodType(int.class, String.class)).invoke("x"));
        report("ないメソッド", () -> lookup.findStatic(Handles.class, "missing", methodType(void.class)));
        report("staticではない", () -> lookup.findStatic(Handles.class, "greet", methodType(String.class, String.class)));
        report("ないフィールド", () -> lookup.findGetter(Handles.class, "missing", int.class));
        report("見えない", () -> MethodHandles.publicLookup().findVirtual(Handles.class, "greet", methodType(String.class, String.class)));
        report("添字", () -> elements.get(object.numbers, 3));
        report("VarHandleの型", () -> wide.set(object, "文字"));
    }
}
