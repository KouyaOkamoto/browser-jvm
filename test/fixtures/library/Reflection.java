import java.io.Serializable;
import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicIntegerFieldUpdater;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReferenceFieldUpdater;

/** Classの情報、フィールドのリフレクション、Unsafeを使う標準ライブラリのクラス。VarHandleを使うAtomicReferenceは、フェーズ3で加える */
public class Reflection {
    interface Shape<T> extends Comparable<Shape<T>> {}

    abstract static class Base<T extends Number> implements Shape<T>, Serializable {
        protected List<? super T> items;
    }

    static class Sample extends Base<Integer> {
        public static final int LIMIT = 3;
        private final Map<String, int[]> table = null;
        volatile int count;
        transient volatile String label = "a";
        @Deprecated long old;
        byte[][] bytes;

        public int compareTo(Shape<Integer> other) {
            return 0;
        }
    }

    record Point(int x, long y) {}

    enum Color { RED, GREEN { } }

    static class Loud {
        static {
            TestOutput.print("Loudの初期化");
        }
    }

    static void describe(Class<?> type) {
        TestOutput.print(type.getName() + "|" + type.getSimpleName() + "|" + type.getTypeName() + "|" + type.getModifiers());
        TestOutput.print("  " + type.isInterface() + type.isArray() + type.isPrimitive() + type.isRecord() + type.isEnum()
            + type.isAnonymousClass() + type.isLocalClass() + type.isMemberClass());
        TestOutput.print("  " + type.getSuperclass() + " " + Arrays.toString(type.getInterfaces()));
        TestOutput.print("  " + type.getGenericSuperclass() + " " + Arrays.toString(type.getGenericInterfaces()));
        TestOutput.print("  " + type.getDeclaringClass() + " " + type.getEnclosingClass() + " " + type.getComponentType());
    }

    static void fields(Class<?> type) {
        for (Field field : type.getDeclaredFields()) {
            TestOutput.print(field.getName() + " " + field.getModifiers() + " " + field.getType() + " " + field.getGenericType());
            TestOutput.print("  " + field);
        }
    }

    static void find(String name) {
        try {
            TestOutput.print(Class.forName(name).getName());
        } catch (ClassNotFoundException e) {
            TestOutput.print("ない: " + e.getMessage());
        }
    }

    public static void main(String[] args) throws Exception {
        class Local {}
        Object anonymous = new Object() {};
        Class<?>[] types = {
            Shape.class, Base.class, Sample.class, Point.class, Color.class, Color.GREEN.getClass(), Local.class, anonymous.getClass(),
            int.class, void.class, int[].class, String[][].class, Point[].class, Object.class, String.class,
        };
        for (Class<?> type : types) describe(type);
        fields(Base.class);
        fields(Sample.class);
        fields(Point.class);
        fields(int[].class);
        TestOutput.print(Sample.class.getFields().length);
        try {
            Sample.class.getDeclaredField("missing");
        } catch (NoSuchFieldException e) {
            TestOutput.print(e.toString());
        }

        find("java.util.ArrayList");
        find("Reflection$Loud");
        find("Reflection$Loud");
        find("[Ljava.lang.String;");
        find("[[I");
        for (String name : new String[] {"int", "java/lang/String", "NoSuch", "[NoSuch", "[LNoSuch;", "", "[", "[V", "Ljava.lang.String;"}) find(name);

        Sample sample = new Sample();
        var count = AtomicIntegerFieldUpdater.newUpdater(Sample.class, "count");
        TestOutput.print(count.addAndGet(sample, 5) + " " + count.compareAndSet(sample, 4, 9) + " " + count.compareAndSet(sample, 5, 9));
        TestOutput.print(sample.count);
        var label = AtomicReferenceFieldUpdater.newUpdater(Sample.class, String.class, "label");
        TestOutput.print(label.getAndSet(sample, "b") + sample.label);
        try {
            AtomicIntegerFieldUpdater.newUpdater(Sample.class, "old");
        } catch (IllegalArgumentException e) {
            TestOutput.print(e.toString());
        }

        AtomicInteger number = new AtomicInteger(7);
        TestOutput.print(number.getAndIncrement() + " " + number.incrementAndGet() + " " + number.compareAndExchange(9, -1) + " " + number.get());
        AtomicLong wide = new AtomicLong(Long.MAX_VALUE);
        TestOutput.print(wide.incrementAndGet());

        Object first = new Object();
        TestOutput.print("" + (first.hashCode() == first.hashCode() && System.identityHashCode(first) == first.hashCode()));
        TestOutput.print(System.identityHashCode(null));
        TestOutput.print("" + (("a" + sample.count).intern() == "a9"));
    }
}
