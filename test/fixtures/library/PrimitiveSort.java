import java.util.Arrays;

/** Arrays.sort(int[])は、中でラムダを使う */
public class PrimitiveSort {
    public static void main(String[] args) {
        int[] numbers = new int[500];
        for (int i = 0; i < numbers.length; i++) numbers[i] = i * 7919 % 1009 - 500;
        Arrays.sort(numbers);
        for (int number : numbers) TestOutput.print(number);
    }
}
