/** まだ動かない機能。どれもメソッド名つきのエラーで落ちる必要がある。 */
public class Unimplemented {}

class UsesLibrary {
    public static void main(String[] args) {
        TestOutput.print(1);
        TestOutput.print(Math.max(1, 2));
    }
}

class UsesNative {
    static native int missing(long x);

    public static void main(String[] args) {
        TestOutput.print(missing(1));
    }
}

class UsesArray {
    static int length() {
        return new int[3].length;
    }

    public static void main(String[] args) {
        TestOutput.print(2);
        TestOutput.print(length());
    }
}

class UsesInitializer {
    static int value = Integer.parseInt("1");

    public static void main(String[] args) {
        TestOutput.print(value);
    }
}

class UsesCatch {
    static int caught(int x) {
        try {
            return 1 / x;
        } catch (ArithmeticException e) {
            return -1;
        }
    }

    public static void main(String[] args) {
        TestOutput.print(caught(0));
    }
}
