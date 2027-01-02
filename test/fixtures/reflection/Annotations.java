import java.lang.annotation.*;
import java.lang.reflect.*;
import java.util.*;

public class Annotations {
    enum Level { LOW, HIGH }
    @Retention(RetentionPolicy.RUNTIME) @interface Tag { String value(); }
    @Retention(RetentionPolicy.RUNTIME) @Repeatable(Notes.class) @interface Note { String value() default "既定"; }
    @Retention(RetentionPolicy.RUNTIME) @interface Notes { Note[] value(); }
    @Retention(RetentionPolicy.RUNTIME) @Inherited @interface All {
        int number() default 7; long big() default 1L << 40; double real() default 0.5; char letter() default '字';
        boolean flag() default true; byte small() default -1; Level level() default Level.HIGH;
        Class<?> type() default List.class; int[] many() default {1, 2, 3}; Tag nested() default @Tag("中"); String[] names() default {};
    }
    @Target(ElementType.TYPE_USE) @Retention(RetentionPolicy.RUNTIME) @interface Used { int value(); }
    @Retention(RetentionPolicy.CLASS) @interface Invisible {}

    @All(number = 9, many = 5, level = Level.LOW, type = int[].class) @Note("一") @Note("二") static class Base {}
    @Invisible @Tag("子") static class Child extends Base {
        @Tag("欄") public @Used(1) String field;
        @Tag("作る") public Child(@Tag("引数") int a, String b) {}
        @Note @Deprecated public @Used(2) List<@Used(3) String> method(@Tag("x") String x, int y, @Note @Tag("z") long z) { return null; }
    }
    record Point(@Tag("横") int x, @Used(4) List<String> names) {}

    public static void main(String[] args) throws Exception {
        for (Annotation a : Child.class.getAnnotations()) {
            // 値の並び順は、本物でも決まっていない
            String text = a.toString();
            String[] parts = text.substring(text.indexOf('(') + 1).replaceAll("\\)$", "").split(", ");
            Arrays.sort(parts);
            System.out.println(a.annotationType() + Arrays.toString(parts));
        }
        All all = Child.class.getAnnotation(All.class);
        System.out.println(all.number() + " " + Arrays.toString(all.many()) + " " + all.level() + " " + all.type() + " " + all.nested().value());
        System.out.println(all.equals(Base.class.getAnnotation(All.class)) + " " + (all.hashCode() == Base.class.getAnnotation(All.class).hashCode()) + " " + all.annotationType());
        System.out.println(Base.class.getAnnotationsByType(Note.class).length + " " + Child.class.isAnnotationPresent(Invisible.class));
        Field field = Child.class.getField("field");
        System.out.println(Arrays.toString(field.getAnnotations()) + " " + field.getAnnotatedType());
        Constructor<?> constructor = Child.class.getConstructor(int.class, String.class);
        System.out.println(Arrays.toString(constructor.getAnnotations()) + Arrays.deepToString(constructor.getParameterAnnotations()));
        Method method = Child.class.getMethod("method", String.class, int.class, long.class);
        System.out.println(Arrays.toString(method.getAnnotations()) + Arrays.deepToString(method.getParameterAnnotations()));
        System.out.println(method.getAnnotatedReturnType() + " " + method.toGenericString());
        System.out.println(All.class.getMethod("many").getDefaultValue().getClass() + " " + All.class.getMethod("nested").getDefaultValue());
        for (RecordComponent c : Point.class.getRecordComponents()) {
            System.out.println(c + " " + c.getGenericType() + " " + Arrays.toString(c.getAnnotations()) + " " + c.getAnnotatedType() + " " + c.getAccessor());
            System.out.println(c.getAccessor().invoke(new Point(3, List.of("名"))));
        }
        for (Parameter p : Point.class.getDeclaredConstructors()[0].getParameters()) System.out.println(p + " " + p.isNamePresent() + " " + p.getModifiers());
        System.out.println(Object.class.getRecordComponents() + " " + FunctionalInterface.class.getAnnotations().length);
    }
}
