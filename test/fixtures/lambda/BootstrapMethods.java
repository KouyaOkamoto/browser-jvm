import java.lang.invoke.*;
import java.util.Arrays;

/** test/support/DynamicCalls.javaが作るクラスの、ブートストラップメソッド */
public class BootstrapMethods {
    static int sites;

    public static Object constant(MethodHandles.Lookup lookup, String name, Class<?> type, Object... args) {
        System.out.println(name + " " + type + " " + Arrays.toString(args) + " " + lookup.lookupClass());
        return switch (name) {
            case "int" -> 7;
            case "long" -> 1L << 40;
            case "float" -> 0.5f;
            case "double" -> 0.1;
            case "char" -> '字';
            case "boolean" -> true;
            case "null" -> null;
            case "wrong" -> "整数ではない";
            default -> name + args.length;
        };
    }
    public static CallSite site(MethodHandles.Lookup lookup, String name, MethodType type) {
        return new ConstantCallSite(MethodHandles.constant(int.class, ++sites));
    }
    public static CallSite failing(MethodHandles.Lookup lookup, String name, MethodType type) throws Exception {
        sites++;
        // LinkageErrorではない例外なら、次も結び付けをやり直す
        if (name.equals("failAgain")) throw new StackOverflowError("やり直した " + sites);
        throw new Exception("結び付けられない " + sites);
    }
    public static void print(int value) { System.out.println("int " + value); }
    public static void print(long value) { System.out.println("long " + value); }
    public static void print(float value) { System.out.println("float " + value); }
    public static void print(double value) { System.out.println("double " + value); }
    public static void print(char value) { System.out.println("char " + value); }
    public static void print(boolean value) { System.out.println("boolean " + value); }
    public static void print(Object value) { System.out.println("object " + value); }

    public static void main(String[] args) throws Throwable {
        Class<?> generated = Class.forName("DynamicCallsMain");
        MethodHandles.Lookup lookup = MethodHandles.lookup();
        lookup.findStatic(generated, "main", MethodType.methodType(void.class, String[].class)).invoke(args);
        for (String name : new String[] {"fail", "failAgain", "failConstant"}) {
            Throwable[] seen = new Throwable[2];
            for (int i = 0; i < 2; i++) {
                try {
                    lookup.findStatic(generated, name, MethodType.methodType(void.class)).invoke();
                } catch (Throwable e) {
                    seen[i] = e;
                    e.printStackTrace(System.out);
                }
            }
            System.out.println(seen[0] == seen[1]);
        }
    }
}
