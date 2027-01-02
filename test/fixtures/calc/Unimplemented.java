/** 動かない間はメソッド名つきのエラーで落ち、動くようになれば本物と一致する必要がある機能。 */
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

class UsesLambda {
    public static void main(String[] args) {
        Runnable action = () -> TestOutput.print(1);
        action.run();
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
