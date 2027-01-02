import java.lang.reflect.*;
import java.util.*;
import java.util.function.*;

public class Members {
    interface Greeter { String greet(String name, int count); default String hi() { return "既定" + greet("x", 1); } void fail() throws java.io.IOException; }
    static abstract class Shape<T extends Comparable<T>> { protected T size; abstract double area() throws Exception; static int made; private int secret = 5; }
    static final class Square extends Shape<Integer> {
        Square(int n) { size = n; made++; }
        private Square() { throw new IllegalStateException("作れない"); }
        @Override double area() { return size * size; }
        private static String join(String head, Object... rest) { return head + Arrays.toString(rest); }
        private long widen(long a, byte b, char c, float d) { return a + b + c + (long) d; }
        static void boom() { throw new ArrayStoreException("中"); }
    }
    enum Color { RED, GREEN { @Override public String toString() { return "緑"; } } }

    interface Check { Object run() throws Throwable; }
    /** hiddenに合う部分は、動かすたびに変わるので消す */
    static void report(String title, Check check, String... hidden) {
        try {
            System.out.println(title + ": " + check.run());
        } catch (Throwable e) {
            String text = e + " / " + e.getCause();
            System.out.println(title + ": " + (hidden.length == 0 ? text : text.replaceAll(hidden[0], "")));
        }
    }

    public static void main(String[] args) throws Throwable {
        for (Class<?> type : new Class<?>[] {Shape.class, Square.class, Greeter.class, Color.class}) {
            System.out.println(type.toGenericString() + " " + Modifier.toString(type.getModifiers()) + " " + type.getGenericSuperclass() + " " + type.getEnclosingClass() + " " + type.getSimpleName());
            List<String> lines = new ArrayList<>();
            for (Method m : type.getDeclaredMethods()) if (!m.isSynthetic()) lines.add(m.toGenericString());
            for (Constructor<?> c : type.getDeclaredConstructors()) lines.add(c.toGenericString());
            for (Field f : type.getDeclaredFields()) lines.add(f.toGenericString());
            Collections.sort(lines);
            lines.forEach(line -> System.out.println("  " + line));
        }
        Constructor<Square> make = Square.class.getDeclaredConstructor(int.class);
        Square square = make.newInstance(4);
        report("生成", () -> make.newInstance("四"));
        report("数", () -> make.newInstance());
        report("例外", () -> Square.class.getDeclaredConstructor().newInstance());
        report("抽象", () -> Shape.class.getDeclaredConstructor().newInstance());
        report("面積", () -> Shape.class.getDeclaredMethod("area").invoke(square));
        report("可変長", () -> Square.class.getDeclaredMethod("join", String.class, Object[].class).invoke(null, "頭", new Object[] {1, 'x'}));
        report("広げる", () -> Square.class.getDeclaredMethod("widen", long.class, byte.class, char.class, float.class).invoke(square, 1, (byte) 2, 'a', 3L));
        report("null", () -> Shape.class.getDeclaredMethod("area").invoke(null));
        report("別の型", () -> Shape.class.getDeclaredMethod("area").invoke("文字"));
        report("中の例外", () -> Square.class.getDeclaredMethod("boom").invoke(null));
        Field secret = Shape.class.getDeclaredField("secret");
        secret.setInt(square, 8);
        report("欄", () -> secret.get(square));
        report("型違いの欄", () -> { secret.set(square, "文字"); return null; });
        report("static欄", () -> Shape.class.getDeclaredField("made").get(null));
        report("ない", () -> Square.class.getMethod("nothing", int.class));
        report("非公開", () -> String.class.getDeclaredMethod("coder").invoke("a"));
        report("他人の非公開", () -> Stranger.class.getDeclaredMethod("hidden").invoke(null));
        // ないクラスを1度探した後でも、定義できる。2度は定義できない
        byte[] made = java.lang.classfile.ClassFile.of().build(java.lang.constant.ClassDesc.of("Made"), builder -> {});
        for (int i = 0; i < 2; i++) report("クラスの定義", () -> java.lang.invoke.MethodHandles.lookup().defineClass(made));
        report("開けない", () -> { String.class.getDeclaredField("value").setAccessible(true); return null; }, "@[0-9a-f]+");
        report("配列", () -> { Object a = Array.newInstance(int.class, 3); Array.set(a, 1, (byte) 5); return Array.getInt(a, 1) + " " + Array.getLength(a) + " " + Array.get(a, 1).getClass(); });
        report("配列の例外", () -> { Array.set(new int[1], 0, "x"); return null; });
        report("多次元", () -> Array.newInstance(String.class, 2, 3).getClass().getName());

        Greeter greeter = (Greeter) Proxy.newProxyInstance(Members.class.getClassLoader(), new Class<?>[] {Greeter.class}, (proxy, method, values) -> {
            if (method.isDefault()) return InvocationHandler.invokeDefault(proxy, method, values);
            if (method.getName().equals("fail")) throw new java.util.concurrent.TimeoutException("宣言のない例外");
            return method.getName() + Arrays.toString(values);
        });
        report("代理", () -> greeter.greet("名", 2));
        report("代理の既定", greeter::hi);
        report("代理の例外", () -> { greeter.fail(); return null; });
        System.out.println(Proxy.isProxyClass(greeter.getClass()) + " " + Color.valueOf("GREEN") + " " + Color.GREEN.getDeclaringClass() + " " + Color.GREEN.getClass().isAnonymousClass());
        class Local {}
        Object anonymous = new Object() {};
        System.out.println(Local.class.getEnclosingMethod() + " " + Local.class.isLocalClass() + " " + anonymous.getClass().getEnclosingMethod() + " [" + anonymous.getClass().getSimpleName() + "]");
        System.out.println(Arrays.stream(Map.class.getDeclaredClasses()).map(Class::getName).toList() + " " + Map.Entry.class.getDeclaringClass());
        System.out.println(Arrays.toString(Square.class.getDeclaredMethod("widen", long.class, byte.class, char.class, float.class).getParameters()));
    }
}

/** Membersとは、入れ子の関係にないクラス */
class Stranger {
    private static String hidden() { return "見えてはいけない"; }
}
