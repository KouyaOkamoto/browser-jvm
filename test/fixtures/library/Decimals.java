import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.MathContext;
import java.math.RoundingMode;

/** BigDecimalとBigInteger。 */
public class Decimals {
    static void print(Object value) { TestOutput.print(String.valueOf(value)); }

    static final String[] VALUES = {
        "0", "0.00", "1", "-1", "0.1", "123.456", "-99.995", "1E+10", "1e-20", "3.14159265358979323846264338327950288",
        "123456789012345678901234567890.123456789", "-0.000000001", "9223372036854775808",
    };

    public static void main(String[] args) {
        for (String text : VALUES) {
            BigDecimal a = new BigDecimal(text);
            print(a + " " + a.toPlainString() + " " + a.toEngineeringString() + " " + a.scale() + " " + a.precision() + " " + a.signum());
            print(a.stripTrailingZeros() + " " + a.negate() + " " + a.unscaledValue() + " " + a.hashCode());
            for (RoundingMode mode : RoundingMode.values()) {
                if (mode != RoundingMode.UNNECESSARY) print(a.setScale(2, mode) + " " + a.round(new MathContext(3, mode)));
            }
            TestOutput.print(a.doubleValue());
            TestOutput.print(a.floatValue());
            TestOutput.print(a.longValue());
            for (String other : VALUES) {
                BigDecimal b = new BigDecimal(other);
                print(a.add(b) + " " + a.subtract(b) + " " + a.multiply(b) + " " + a.compareTo(b) + " " + a.equals(b) + " " + a.max(b));
                if (b.signum() == 0) continue;
                print(a.divide(b, MathContext.DECIMAL128) + " " + a.divide(b, 5, RoundingMode.HALF_EVEN) + " " + a.remainder(b));
            }
        }
        print(new BigDecimal(0.1));
        print(BigDecimal.valueOf(0.1).pow(30));
        print(new BigDecimal("2").sqrt(new MathContext(60)));
        integers();
        failures();
    }

    static void integers() {
        BigInteger factorial = BigInteger.ONE;
        for (int i = 2; i <= 200; i++) factorial = factorial.multiply(BigInteger.valueOf(i));
        print(factorial);
        print(factorial.toString(16));
        BigInteger power = BigInteger.TWO.pow(5000).subtract(BigInteger.ONE);
        print(factorial.multiply(power).mod(new BigInteger("1000000000000000000000007")));
        print(power.multiply(power).divide(factorial).bitLength());
        print(BigInteger.valueOf(3).modPow(factorial, new BigInteger("998244353")) + " " + factorial.gcd(power));
        print(factorial.shiftRight(700).xor(BigInteger.valueOf(-12345)) + " " + factorial.negate().shiftRight(1200));
    }

    static void failures() {
        try {
            BigDecimal.ONE.divide(new BigDecimal("3"));
        } catch (ArithmeticException e) {
            print(e);
        }
        try {
            BigDecimal.ONE.divide(BigDecimal.ZERO);
        } catch (ArithmeticException e) {
            print(e);
        }
        try {
            new BigDecimal("1.5").setScale(0, RoundingMode.UNNECESSARY);
        } catch (ArithmeticException e) {
            print(e);
        }
        try {
            new BigDecimal("1x");
        } catch (NumberFormatException e) {
            print(e);
        }
    }
}
