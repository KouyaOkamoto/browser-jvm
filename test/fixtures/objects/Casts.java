/** instanceofとキャスト。形が同じクラスも区別する。 */
public class Casts {
    interface I {}
    interface J extends I {}
    static class A { int x; }
    static class B { int x; }
    static class C extends A implements J {}

    static void check(Object o) {
        TestOutput.print((o instanceof A ? 1 : 0) + (o instanceof B ? 2 : 0) + (o instanceof C ? 4 : 0) + (o instanceof I ? 8 : 0)
            + (o instanceof J ? 16 : 0) + (o instanceof Object ? 32 : 0) + (o instanceof Object[] ? 64 : 0) + (o instanceof A[] ? 128 : 0)
            + (o instanceof I[] ? 256 : 0) + (o instanceof int[] ? 512 : 0) + (o instanceof Object[][] ? 1024 : 0)
            + (o instanceof Cloneable ? 2048 : 0) + (o instanceof java.io.Serializable ? 4096 : 0) + (o instanceof long[][] ? 8192 : 0));
    }

    public static void main(String[] args) {
        Object[] all = {null, new A(), new B(), new C(), new Object(), new A[1], new C[1], new int[1], new int[1][1], new long[1][1], new C[1][1], new I[0], new Object[0]};
        for (int round = 0; round < 3; round++) for (Object o : all) check(o);
        A a = (A) all[3];
        I i = (I) all[3];
        TestOutput.print(a == i ? 1 : 0);
        TestOutput.print((String) all[0] == null ? 1 : 0);
        Object[] asObjects = (Object[]) all[6];
        asObjects[0] = new C();
        TestOutput.print(((A[]) asObjects)[0] instanceof C ? 1 : 0);
    }
}
class CastFails { public static void main(String[] args) { Object o = new Casts.A(); Casts.B b = (Casts.B) o; } }
class CastArrayFails { public static void main(String[] args) { Object o = new int[1]; Object[] b = (Object[]) o; } }
class CastMixedFails { public static void main(String[] args) { Object o = new Object(); CastFails b = (CastFails) o; } }
class StoreFails { public static void main(String[] args) { Object[] o = new Casts.A[1]; o[0] = new Casts.C(); o[0] = new Casts.B(); } }
class IndexFails { public static void main(String[] args) { int[] o = new int[3]; TestOutput.print(o[2]); TestOutput.print(o[3]); } }
class NegativeIndexFails { public static void main(String[] args) { Object[] o = new Object[3]; o[-1] = null; } }
class NegativeSizeFails { public static void main(String[] args) { int n = -5; TestOutput.print(new long[2][n].length); } }
