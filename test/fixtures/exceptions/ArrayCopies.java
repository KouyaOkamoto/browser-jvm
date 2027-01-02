/** System.arraycopyの結果と、失敗したときのメッセージ。 */
public class ArrayCopies {
    static void copy(Object from, int at, Object to, int toAt, int count) {
        try {
            System.arraycopy(from, at, to, toAt, count);
            TestOutput.print(1);
        } catch (RuntimeException e) {
            TestOutput.print(e instanceof ArrayStoreException ? 2 : e instanceof IndexOutOfBoundsException ? 3 : 4);
            TestOutput.print(e.getMessage());
        }
    }

    public static void main(String[] args) {
        int[] numbers = {1, 2, 3, 4, 5};
        // 重なる範囲
        copy(numbers, 0, numbers, 1, 4);
        for (int n : numbers) TestOutput.print(n);
        copy(numbers, 1, numbers, 0, 4);
        for (int n : numbers) TestOutput.print(n);
        copy(numbers, 5, numbers, 5, 0);
        copy(null, 0, numbers, 0, 1);
        copy(numbers, 0, null, 0, 1);
        copy("text", 0, numbers, 0, 1);
        copy(numbers, 0, "text", 0, 1);
        copy(numbers, 0, new long[5], 0, 1);
        copy(numbers, 0, new Object[5], 0, 1);
        copy(new String[2], 0, numbers, 0, 1);
        copy(new boolean[2], 0, new byte[2], 0, 1);
        copy(numbers, -1, numbers, 0, 1);
        copy(numbers, 0, numbers, -2, 1);
        copy(numbers, 0, numbers, 0, -3);
        copy(numbers, 3, numbers, 0, 3);
        copy(numbers, 0, numbers, 3, 3);
        copy(numbers, 2147483647, numbers, 0, 2147483647);
        copy(new String[2], 2, new Object[2], 0, 1);
        Object[] mixed = {"a", null, new ArrayCopies(), "b"};
        String[] strings = new String[4];
        copy(mixed, 0, strings, 1, 3);
        TestOutput.print(strings[1]);
        TestOutput.print(strings[3]);
        copy(new int[1][1], 0, new Object[1], 0, 1);
        copy(new Object[] {"x"}, 0, new int[1][], 0, 1);
    }
}
