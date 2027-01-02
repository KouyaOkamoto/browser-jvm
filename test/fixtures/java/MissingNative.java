/** 中身のないnativeメソッドを呼ぶ。JVMの機能が増えても、必ず失敗する */
public class MissingNative {
    static native void missing();

    public static void main(String[] args) {
        missing();
    }
}
