/** nullを使う、すべての種類の操作。mainごとに1つずつ試す。 */
public class NullFails { int x; int get() { return x; } private int hidden() { return x; } static NullFails none() { return null; } }
class NullGet { public static void main(String[] args) { TestOutput.print(NullFails.none().x); } }
class NullPut { public static void main(String[] args) { NullFails.none().x = 1; } }
class NullCall { public static void main(String[] args) { TestOutput.print(NullFails.none().get()); } }
class NullInterface { public static void main(String[] args) { Runnable r = null; r.run(); } }
class NullArray { public static void main(String[] args) { int[] a = null; TestOutput.print(a[0]); } }
class NullArrayStore { public static void main(String[] args) { Object[] a = null; a[0] = null; } }
class NullLength { public static void main(String[] args) { long[] a = null; TestOutput.print(a.length); } }
class NullClone { public static void main(String[] args) { long[] a = null; TestOutput.print(a.clone().length); } }
