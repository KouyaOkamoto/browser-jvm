import java.io.File;

/** クラスパスを "." にして動かす */
public class WorkingDirectory {
    public static void main(String[] args) throws Exception {
        System.out.println(System.getProperty("user.dir").equals(new File("").getAbsolutePath()) + " " + new File(".").getCanonicalPath().equals(System.getProperty("user.dir")));
        System.out.println(new File(".").isDirectory() + " " + new File("NoSuchClass.class").exists() + " " + new File("no-such-file").exists());
        System.out.println(ClassLoader.getSystemResource("no-such-resource"));
        for (String name : new String[] {"java.util.logging.Shadowed", "NoSuchClass"}) {
            try {
                System.out.println(Class.forName(name));
            } catch (ClassNotFoundException e) {
                System.out.println(e);
            }
        }
        try (var in = Object.class.getResourceAsStream("/java/lang/Object.class")) {
            System.out.println(in.readAllBytes().length > 1000);
        }
    }
}
