/** JVMが投げる例外を捕まえ、メッセージを比べる。 */
public class Messages {
    int number;
    Messages next;
    Messages[] many;
    int[][] grid;
    static Messages shared;
    static int[] numbers;

    interface Action { void run() throws Throwable; }

    Messages self() { return next; }
    static Messages make(String s, int i, long[] l, Messages m) { return null; }
    String text(Object o, int[][] a) { return null; }

    static void show(Throwable e) { TestOutput.print(e.getMessage()); }

    static void nulls(Messages parameter, int[] array, int index, boolean[] flags) {
        Messages local = parameter;
        try { parameter.number = 1; } catch (NullPointerException e) { show(e); }
        try { TestOutput.print(parameter.number); } catch (NullPointerException e) { show(e); }
        try { local.self(); } catch (NullPointerException e) { show(e); }
        try { array[index] = 1; } catch (NullPointerException e) { show(e); }
        try { TestOutput.print(array[0]); } catch (NullPointerException e) { show(e); }
        try { TestOutput.print(array.length); } catch (NullPointerException e) { show(e); }
        try { flags[1] = true; } catch (NullPointerException e) { show(e); }
        try { shared.next = null; } catch (NullPointerException e) { show(e); }
        try { numbers[2]++; } catch (NullPointerException e) { show(e); }
        try { make("", 1, null, null).text(null, null); } catch (NullPointerException e) { show(e); }
        try { make("", 1, null, null).self().self(); } catch (NullPointerException e) { show(e); }
        try { ((Messages) null).self(); } catch (NullPointerException e) { show(e); }
        try { synchronized (shared) { index++; } } catch (NullPointerException e) { show(e); }
        try { throw (RuntimeException) null; } catch (NullPointerException e) { show(e); }
        parameter = new Messages();
        try { parameter.next.next.number = 1; } catch (NullPointerException e) { show(e); }
        try { parameter.many[index].number = 1; } catch (NullPointerException e) { show(e); }
        parameter.many = new Messages[3];
        try { parameter.many[index].number = 1; } catch (NullPointerException e) { show(e); }
        try { parameter.many[2].self(); } catch (NullPointerException e) { show(e); }
        parameter.grid = new int[300][];
        try { parameter.grid[index + 1][0] = 1; } catch (NullPointerException e) { show(e); }
        try { parameter.grid[200][index] = 1; } catch (NullPointerException e) { show(e); }
        try { (index > 0 ? local : shared).self(); } catch (NullPointerException e) { show(e); }
        try { ((CharSequence) parameter.text(null, null)).length(); } catch (NullPointerException e) { show(e); }
        try { parameter.instance(); } catch (NullPointerException e) { show(e); }
        try { parameter = null; parameter.self(); } catch (NullPointerException e) { show(e); }
        try { new NullPointerException().fillInStackTrace(); throw new NullPointerException(); } catch (NullPointerException e) { show(e); }
        try { throw new NullPointerException("given"); } catch (NullPointerException e) { show(e); }
    }

    void instance() { next.number = many[0].number; }

    public static void main(String[] args) {
        nulls(null, null, 1, null);
        Object o = "text";
        try { Integer i = (Integer) o; } catch (ClassCastException e) { show(e); }
        try { Messages m = (Messages) o; } catch (ClassCastException e) { show(e); }
        try { Object[] a = new String[1]; a[0] = new Messages(); } catch (ArrayStoreException e) { show(e); }
        try { TestOutput.print(new int[2][3][1].length + (new int[4][5])[args.length == 0 ? 9 : 1].length); } catch (ArrayIndexOutOfBoundsException e) { show(e); }
        try { Object x = new int[-1]; } catch (NegativeArraySizeException e) { show(e); }
        try { TestOutput.print(1 % (args.length)); } catch (ArithmeticException e) { show(e); }
        try { TestOutput.print(1L / (args.length)); } catch (ArithmeticException e) { show(e); }
    }
}
