/** クラスの初期化のときに、親のインターフェースも初期化される場合とされない場合。 */
public class Interfaces {
    static int noted(int value) {
        TestOutput.print(value);
        return value;
    }
}

interface WithDefault {
    int VALUE = Interfaces.noted(1);

    default void method() {}
}

interface ExtendsWithDefault extends WithDefault {}

interface WithoutDefault {
    int VALUE = Interfaces.noted(2);

    void method();

    static void helper() {}
}

class DirectInterface implements WithDefault {
    public static void main(String[] args) {
        TestOutput.print(3);
    }
}

class IndirectInterface implements ExtendsWithDefault {
    public static void main(String[] args) {
        TestOutput.print(4);
    }
}

class ParentInterface extends DirectInterface {
    public static void main(String[] args) {
        TestOutput.print(5);
    }
}

/** defaultメソッドのないインターフェースは、実装クラスの初期化では初期化されない */
abstract class UninitializedInterface implements WithoutDefault {
    public static void main(String[] args) {
        TestOutput.print(6);
    }
}

/** インターフェースの初期化では、親のインターフェースは初期化されない */
interface InterfaceMain extends WithDefault {
    static void main(String[] args) {
        TestOutput.print(7);
    }
}
