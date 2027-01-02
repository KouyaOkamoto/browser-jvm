/** mainの引数は、中身を使わなくてもnullではない。 */
public class Arguments {
    static int isNull(Object x) {
        return x == null ? 1 : 0;
    }

    public static void main(String[] args) {
        TestOutput.print(args == null ? 1 : 0);
        TestOutput.print(isNull(args));
        TestOutput.print(isNull(null));
    }
}

class UsesArguments {
    public static void main(String[] args) {
        TestOutput.print(args.length);
    }
}
