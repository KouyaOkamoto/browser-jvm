public class DivideByZero {
    static long divide(int kind, int zero) {
        return switch (kind) {
            case 0 -> 1 / zero;
            case 1 -> 1 % zero;
            case 2 -> 1L / zero;
            default -> 1L % zero;
        };
    }
}

class DivideInt {
    public static void main(String[] args) {
        TestOutput.print(1);
        TestOutput.print(DivideByZero.divide(0, 0));
    }
}

class RemainderInt {
    public static void main(String[] args) {
        TestOutput.print(DivideByZero.divide(1, 0));
    }
}

class DivideLong {
    public static void main(String[] args) {
        TestOutput.print(DivideByZero.divide(2, 0));
    }
}

class RemainderLong {
    public static void main(String[] args) {
        TestOutput.print(DivideByZero.divide(3, 0));
    }
}
