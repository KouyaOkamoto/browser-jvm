/** クラスの初期化の順番。 */
public class Initialization {
    static int noted(int value) {
        TestOutput.print(value);
        return value;
    }

    interface Constant { int INLINE = 5; int COMPUTED = noted(100); }
    interface Defaulted { int VALUE = noted(101); default void method() {} }
    static class Parent { static int p = noted(1); static { noted(p + 1); } static int shared = 40; static void touch() {} }
    static class Child extends Parent implements Constant, Defaulted { static final int LITERAL = 9; static final long BIG = 1L << 40; static int c = noted(3); }
    static class Other { static int o = noted(50); static void method() {} }
    static class Created { static { noted(60); } Created() { noted(61); } }
    static class Top { static { noted(70); } }
    interface Early { int VALUE = noted(71); default void early() {} }
    static class Bottom extends Top implements Early { static { noted(72); } static int value = 73; }
    static class Unused { static { noted(999); } }

    // 互いに初期化し合うクラス。途中の値が見える
    static class Left { static int value = noted(Right.value + 1); static int late = 5; }
    static class Right { static int value = noted(Left.late + 10); }

    static long first = noted(0);

    public static void main(String[] args) {
        noted(200);
        TestOutput.print(Child.LITERAL);
        TestOutput.print(Child.BIG);
        TestOutput.print(Constant.INLINE);
        noted(201);
        // 親のフィールドを子の名前で使っても、子は初期化されない
        TestOutput.print(Child.shared);
        noted(202);
        Child[] array = new Child[1];
        TestOutput.print(array[0] instanceof Child ? 1 : 0);
        noted(203);
        TestOutput.print(Child.c);
        TestOutput.print(Child.COMPUTED);
        for (int i = 0; i < 2; i++) Other.method();
        new Created();
        new Created();
        // 親クラス、親インターフェース、自分の順
        TestOutput.print(Bottom.value);
        TestOutput.print(Left.value);
        TestOutput.print(Right.value);
        Child.shared += 2;
        TestOutput.print(Parent.shared);
        TestOutput.print(first);
    }
}
