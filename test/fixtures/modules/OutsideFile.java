import java.io.File;

/** クラスパスの外の、実在するファイル。作るまでは、「ない」と答えずに「未実装」で落ちなければならない */
public class OutsideFile {
    public static void main(String[] args) {
        System.out.println(new File("/etc/passwd").exists());
    }
}
