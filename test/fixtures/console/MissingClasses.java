public class MissingClasses {
    static void find(String name, ClassLoader loader) {
        try {
            System.out.println(Class.forName(name, true, loader));
        } catch (ClassNotFoundException e) {
            e.printStackTrace(System.out);
        }
    }

    public static void main(String[] args) throws Exception {
        ClassLoader loader = ClassLoader.getSystemClassLoader();
        String[] names = {
            "no.Such", "NoSuch", "java.util.NoSuch", "java.sql.NoSuch", "[Lno.Such;", "[[LNoSuch;", "[NoSuch", "[", "[V", "", "int",
            "java/lang/String", "Ljava.lang.String;", "a..b", ".a", "a.", "日本語.ない", "no such", "no;Such", "no[Such",
        };
        for (String name : names) {
            System.out.println("--- " + name);
            find(name, loader);
            find(name, null);
        }
        try {
            loader.loadClass("no.Such");
        } catch (ClassNotFoundException e) {
            e.printStackTrace(System.out);
        }
        byte[] bytes = "0123456789".repeat(2000).getBytes();
        System.out.write(bytes, 7, 15000);
        System.out.println();
        Class.forName("no.Such");
    }
}
