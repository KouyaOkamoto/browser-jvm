package p;

/** 上書きになる場合とならない場合、総称型の橋渡しメソッド、ひし形の継承。 */
public class Dispatch extends q.Middle {
    // p.Base.hiddenだけを上書きする
    int hidden() { return 100; }

    // p.Baseとq.Middleの両方のwidenedを上書きする
    public int widened() { return 300; }

    interface Source<T> { T get(); default int rank() { return 1; } }
    interface Left<T> extends Source<T> { default int rank() { return 2; } }
    interface Right<T> extends Source<T> {}
    static class Box implements Left<int[]>, Right<int[]> {
        final int[] value = {7};
        public int[] get() { return value; }
    }
    static class Plain { public int rank() { return 3; } }
    // クラスのメソッドは、defaultメソッドより優先される
    static class Inherits extends Plain implements Right<Object> { public Object get() { return this; } }
    static abstract class Partial implements Source<Object> { int viaAbstract() { return get() == null ? 1 : 0; } }
    static class Complete extends Partial { public Object get() { return null; } }
    static class Overrides extends Box { public int rank() { return 4 + super.rank(); } }

    static int ranks(Source<?>... sources) {
        int all = 0;
        for (Source<?> source : sources) all = all * 10 + source.rank();
        return all;
    }

    public static void main(String[] args) {
        Dispatch d = new Dispatch();
        TestOutput.take(d.callHidden());
        TestOutput.take(d.callMiddle());
        TestOutput.take(d.callOpen());
        TestOutput.take(d.callWidened());
        TestOutput.take(d.callBaseWidened());
        TestOutput.take(new q.Middle().callWidened());
        TestOutput.take(new q.Middle().callBaseWidened());
        TestOutput.take(new q.Middle().callHidden());
        Source<int[]> box = new Box();
        TestOutput.take(box.get()[0]);
        TestOutput.take(ranks(box, new Inherits(), new Complete(), new Overrides(), box));
        TestOutput.take(new Complete().viaAbstract());
        Object o = new Inherits();
        TestOutput.take(o.equals(o) ? 1 : 0);
        TestOutput.take(o.equals(d) ? 1 : 0);
    }
}
