package q;

public class Middle extends p.Base {
    // 別のパッケージなので、p.Base.hiddenを上書きしない
    int hidden() { return 10; }
    protected int open() { return 20; }
    // 別のパッケージでは上書きにならないが、publicなので、さらに子のクラスには上書きされる
    public int widened() { return 30; }
    public int callWidened() { return widened(); }
    public int callMiddle() { return hidden(); }
}
