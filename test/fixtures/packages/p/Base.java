package p;

public class Base {
    int hidden() { return 1; }
    protected int open() { return 2; }
    int widened() { return 3; }
    public int callBaseWidened() { return widened(); }
    public int callHidden() { return hidden(); }
    public int callOpen() { return open(); }
}
