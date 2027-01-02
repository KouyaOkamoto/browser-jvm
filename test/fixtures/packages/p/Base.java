package p;

public class Base {
    int hidden() { return 1; }
    protected int open() { return 2; }
    public int callHidden() { return hidden(); }
    public int callOpen() { return open(); }
}
