package q;

public class Middle extends p.Base {
    // 別のパッケージなので、p.Base.hiddenを上書きしない
    int hidden() { return 10; }
    protected int open() { return 20; }
    public int callMiddle() { return hidden(); }
}
