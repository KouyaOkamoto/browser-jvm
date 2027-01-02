/** 4つの数値型の演算、比較、型変換を、境界値の組み合わせすべてで試す。 */
public class Boundaries {
    static final int INTVALUES = 27;

    static int intValue(int index) {
        switch (index) {
            case 0: return 0;
            case 1: return 1;
            case 2: return -1;
            case 3: return 2;
            case 4: return -2;
            case 5: return 7;
            case 6: return -13;
            case 7: return 31;
            case 8: return 32;
            case 9: return 33;
            case 10: return 127;
            case 11: return 128;
            case 12: return -128;
            case 13: return -129;
            case 14: return 255;
            case 15: return 256;
            case 16: return 32767;
            case 17: return 32768;
            case 18: return -32768;
            case 19: return -32769;
            case 20: return 65535;
            case 21: return 65536;
            case 22: return 123456789;
            case 23: return Integer.MAX_VALUE;
            case 24: return Integer.MIN_VALUE;
            case 25: return Integer.MAX_VALUE - 1;
            case 26: return Integer.MIN_VALUE + 1;
            default: return 0;
        }
    }

    static final int LONGVALUES = 22;

    static long longValue(int index) {
        switch (index) {
            case 0: return 0L;
            case 1: return 1L;
            case 2: return -1L;
            case 3: return 2L;
            case 4: return -7L;
            case 5: return 13L;
            case 6: return 63L;
            case 7: return 64L;
            case 8: return 65L;
            case 9: return 4294967295L;
            case 10: return 4294967296L;
            case 11: return -4294967296L;
            case 12: return 2147483647L;
            case 13: return 2147483648L;
            case 14: return -2147483648L;
            case 15: return -2147483649L;
            case 16: return 9007199254740993L;
            case 17: return 1234567890123456789L;
            case 18: return Long.MAX_VALUE;
            case 19: return Long.MIN_VALUE;
            case 20: return Long.MAX_VALUE - 1;
            case 21: return Long.MIN_VALUE + 1;
            default: return 0;
        }
    }

    static final int FLOATVALUES = 26;

    static float floatValue(int index) {
        switch (index) {
            case 0: return 0f;
            case 1: return -0f;
            case 2: return 1f;
            case 3: return -1f;
            case 4: return 0.5f;
            case 5: return -1.5f;
            case 6: return 2.5f;
            case 7: return 3f;
            case 8: return 0.1f;
            case 9: return 16777216f;
            case 10: return 16777217f;
            case 11: return 2147483647f;
            case 12: return -2147483648f;
            case 13: return 2147483648f;
            case 14: return 9.223372E18f;
            case 15: return -9.223372E18f;
            case 16: return 1e20f;
            case 17: return -1e20f;
            case 18: return Float.MIN_VALUE;
            case 19: return -Float.MIN_VALUE;
            case 20: return Float.MIN_NORMAL;
            case 21: return Float.MAX_VALUE;
            case 22: return -Float.MAX_VALUE;
            case 23: return Float.POSITIVE_INFINITY;
            case 24: return Float.NEGATIVE_INFINITY;
            case 25: return Float.NaN;
            default: return 0;
        }
    }

    static final int DOUBLEVALUES = 30;

    static double doubleValue(int index) {
        switch (index) {
            case 0: return 0.0;
            case 1: return -0.0;
            case 2: return 1.0;
            case 3: return -1.0;
            case 4: return 0.5;
            case 5: return -1.5;
            case 6: return 2.5;
            case 7: return 3.0;
            case 8: return 0.1;
            case 9: return 9007199254740993.0;
            case 10: return 2147483647.0;
            case 11: return 2147483647.5;
            case 12: return -2147483648.5;
            case 13: return -2147483649.0;
            case 14: return 9.223372036854775807E18;
            case 15: return -9.223372036854775808E18;
            case 16: return 1e19;
            case 17: return -1e300;
            case 18: return 1.1754943508222875E-38;
            case 19: return 1e-46;
            case 20: return 3.4028235677973366E38;
            case 21: return 3.4028235E38;
            case 22: return Double.MIN_VALUE;
            case 23: return -Double.MIN_VALUE;
            case 24: return Double.MIN_NORMAL;
            case 25: return Double.MAX_VALUE;
            case 26: return -Double.MAX_VALUE;
            case 27: return Double.POSITIVE_INFINITY;
            case 28: return Double.NEGATIVE_INFINITY;
            case 29: return Double.NaN;
            default: return 0;
        }
    }

    static void binary(int a, int b) {
        TestOutput.print(a + b);
        TestOutput.print(a - b);
        TestOutput.print(a * b);
        if (b != 0) {
            TestOutput.print(a / b);
            TestOutput.print(a % b);
        }
        TestOutput.print(a & b);
        TestOutput.print(a | b);
        TestOutput.print(a ^ b);
        TestOutput.print(a << b);
        TestOutput.print(a >> b);
        TestOutput.print(a >>> b);
        int bits = 0;
        if (a < b) bits |= 1;
        if (!(a < b)) bits |= 64;
        bits += (a < b ? 1 : 0) << 12;
        if (a <= b) bits |= 2;
        if (!(a <= b)) bits |= 128;
        bits += (a <= b ? 1 : 0) << 13;
        if (a > b) bits |= 4;
        if (!(a > b)) bits |= 256;
        bits += (a > b ? 1 : 0) << 14;
        if (a >= b) bits |= 8;
        if (!(a >= b)) bits |= 512;
        bits += (a >= b ? 1 : 0) << 15;
        if (a == b) bits |= 16;
        if (!(a == b)) bits |= 1024;
        bits += (a == b ? 1 : 0) << 16;
        if (a != b) bits |= 32;
        if (!(a != b)) bits |= 2048;
        bits += (a != b ? 1 : 0) << 17;
        TestOutput.print(bits);
    }

    static void unary(int a) {
        TestOutput.print(-a);
        TestOutput.print(~a);
        TestOutput.print((int) a);
        TestOutput.print((long) a);
        TestOutput.print((float) a);
        TestOutput.print((double) a);
        TestOutput.print((byte) a);
        TestOutput.print((short) a);
        TestOutput.print((char) a);
        TestOutput.print(narrowByte((byte) a));
        TestOutput.print(narrowShort((short) a));
        TestOutput.print(narrowChar((char) a));
        int b = a;
        b++;
        TestOutput.print(b);
        b -= 2;
        TestOutput.print(b);
    }

    static void binary(long a, long b) {
        TestOutput.print(a + b);
        TestOutput.print(a - b);
        TestOutput.print(a * b);
        if (b != 0) {
            TestOutput.print(a / b);
            TestOutput.print(a % b);
        }
        TestOutput.print(a & b);
        TestOutput.print(a | b);
        TestOutput.print(a ^ b);
        TestOutput.print(a << b);
        TestOutput.print(a >> b);
        TestOutput.print(a >>> b);
        int bits = 0;
        if (a < b) bits |= 1;
        if (!(a < b)) bits |= 64;
        bits += (a < b ? 1 : 0) << 12;
        if (a <= b) bits |= 2;
        if (!(a <= b)) bits |= 128;
        bits += (a <= b ? 1 : 0) << 13;
        if (a > b) bits |= 4;
        if (!(a > b)) bits |= 256;
        bits += (a > b ? 1 : 0) << 14;
        if (a >= b) bits |= 8;
        if (!(a >= b)) bits |= 512;
        bits += (a >= b ? 1 : 0) << 15;
        if (a == b) bits |= 16;
        if (!(a == b)) bits |= 1024;
        bits += (a == b ? 1 : 0) << 16;
        if (a != b) bits |= 32;
        if (!(a != b)) bits |= 2048;
        bits += (a != b ? 1 : 0) << 17;
        TestOutput.print(bits);
    }

    static void unary(long a) {
        TestOutput.print(-a);
        TestOutput.print(~a);
        TestOutput.print((int) a);
        TestOutput.print((long) a);
        TestOutput.print((float) a);
        TestOutput.print((double) a);
        TestOutput.print((byte) a);
        TestOutput.print((short) a);
        TestOutput.print((char) a);
        TestOutput.print(narrowByte((byte) a));
        TestOutput.print(narrowShort((short) a));
        TestOutput.print(narrowChar((char) a));
        long b = a;
        b++;
        TestOutput.print(b);
        b -= 2;
        TestOutput.print(b);
    }

    static void binary(float a, float b) {
        TestOutput.print(a + b);
        TestOutput.print(a - b);
        TestOutput.print(a * b);
        TestOutput.print(a / b);
        TestOutput.print(a % b);
        int bits = 0;
        if (a < b) bits |= 1;
        if (!(a < b)) bits |= 64;
        bits += (a < b ? 1 : 0) << 12;
        if (a <= b) bits |= 2;
        if (!(a <= b)) bits |= 128;
        bits += (a <= b ? 1 : 0) << 13;
        if (a > b) bits |= 4;
        if (!(a > b)) bits |= 256;
        bits += (a > b ? 1 : 0) << 14;
        if (a >= b) bits |= 8;
        if (!(a >= b)) bits |= 512;
        bits += (a >= b ? 1 : 0) << 15;
        if (a == b) bits |= 16;
        if (!(a == b)) bits |= 1024;
        bits += (a == b ? 1 : 0) << 16;
        if (a != b) bits |= 32;
        if (!(a != b)) bits |= 2048;
        bits += (a != b ? 1 : 0) << 17;
        TestOutput.print(bits);
    }

    static void unary(float a) {
        TestOutput.print(-a);
        TestOutput.print((int) a);
        TestOutput.print((long) a);
        TestOutput.print((float) a);
        TestOutput.print((double) a);
        TestOutput.print((byte) a);
        TestOutput.print((short) a);
        TestOutput.print((char) a);
        TestOutput.print(narrowByte((byte) a));
        TestOutput.print(narrowShort((short) a));
        TestOutput.print(narrowChar((char) a));
        float b = a;
        b++;
        TestOutput.print(b);
        b -= 2;
        TestOutput.print(b);
    }

    static void binary(double a, double b) {
        TestOutput.print(a + b);
        TestOutput.print(a - b);
        TestOutput.print(a * b);
        TestOutput.print(a / b);
        TestOutput.print(a % b);
        int bits = 0;
        if (a < b) bits |= 1;
        if (!(a < b)) bits |= 64;
        bits += (a < b ? 1 : 0) << 12;
        if (a <= b) bits |= 2;
        if (!(a <= b)) bits |= 128;
        bits += (a <= b ? 1 : 0) << 13;
        if (a > b) bits |= 4;
        if (!(a > b)) bits |= 256;
        bits += (a > b ? 1 : 0) << 14;
        if (a >= b) bits |= 8;
        if (!(a >= b)) bits |= 512;
        bits += (a >= b ? 1 : 0) << 15;
        if (a == b) bits |= 16;
        if (!(a == b)) bits |= 1024;
        bits += (a == b ? 1 : 0) << 16;
        if (a != b) bits |= 32;
        if (!(a != b)) bits |= 2048;
        bits += (a != b ? 1 : 0) << 17;
        TestOutput.print(bits);
    }

    static void unary(double a) {
        TestOutput.print(-a);
        TestOutput.print((int) a);
        TestOutput.print((long) a);
        TestOutput.print((float) a);
        TestOutput.print((double) a);
        TestOutput.print((byte) a);
        TestOutput.print((short) a);
        TestOutput.print((char) a);
        TestOutput.print(narrowByte((byte) a));
        TestOutput.print(narrowShort((short) a));
        TestOutput.print(narrowChar((char) a));
        double b = a;
        b++;
        TestOutput.print(b);
        b -= 2;
        TestOutput.print(b);
    }

    static byte narrowByte(byte a) {
        return ++a;
    }

    static short narrowShort(short a) {
        return ++a;
    }

    static char narrowChar(char a) {
        return ++a;
    }

    public static void main(String[] args) {
        for (int i = 0; i < INTVALUES; i++) {
            unary(intValue(i));
            for (int j = 0; j < INTVALUES; j++) binary(intValue(i), intValue(j));
        }
        for (int i = 0; i < LONGVALUES; i++) {
            unary(longValue(i));
            for (int j = 0; j < LONGVALUES; j++) binary(longValue(i), longValue(j));
        }
        for (int i = 0; i < FLOATVALUES; i++) {
            unary(floatValue(i));
            for (int j = 0; j < FLOATVALUES; j++) binary(floatValue(i), floatValue(j));
        }
        for (int i = 0; i < DOUBLEVALUES; i++) {
            unary(doubleValue(i));
            for (int j = 0; j < DOUBLEVALUES; j++) binary(doubleValue(i), doubleValue(j));
        }
        // 幅の違う型の組み合わせ
        for (int i = 0; i < INTVALUES; i++) {
            for (int j = 0; j < LONGVALUES; j++) {
                TestOutput.print(longValue(j) << intValue(i));
                TestOutput.print(longValue(j) >> intValue(i));
                TestOutput.print(longValue(j) >>> intValue(i));
                TestOutput.print(intValue(i) << longValue(j));
                TestOutput.print(intValue(i) * longValue(j));
                TestOutput.print(intValue(i) + 0.5f * longValue(j));
                TestOutput.print(intValue(i) - 0.5 * longValue(j));
            }
        }
    }
}
