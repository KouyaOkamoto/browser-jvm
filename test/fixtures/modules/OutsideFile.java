import java.io.File;

/** クラスパスの外の、実在するファイル */
public class OutsideFile {
    public static void main(String[] args) {
        System.out.println(new File("/etc/passwd").exists());
    }
}
