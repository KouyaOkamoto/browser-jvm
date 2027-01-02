import java.sql.Timestamp;
import java.util.ServiceLoader;
import java.util.logging.Level;

/** java.base以外のモジュールのクラスが、正しいモジュールとクラスローダーに入る */
public class OtherModules {
    static void describe(Class<?> type) {
        ClassLoader loader = type.getClassLoader();
        System.out.println(type.getName() + " " + type.getModule().getName() + " " + (loader == null ? null : loader.getName()) + " " + type.getPackageName());
    }

    public static void main(String[] args) throws Exception {
        for (String name : new String[] {"java.util.logging.Logger", "java.sql.Driver", "com.sun.tools.javac.Main", "[Ljava.sql.Date;", "OtherModules"}) {
            describe(Class.forName(name));
        }
        ClassLoader platform = ClassLoader.getPlatformClassLoader();
        System.out.println(Class.forName("java.sql.Date", false, platform) == java.sql.Date.class);
        for (ClassLoader loader : new ClassLoader[] {platform, null}) {
            for (String name : new String[] {"OtherModules", "java.sql.Date"}) {
                try {
                    System.out.println(Class.forName(name, false, loader));
                } catch (ClassNotFoundException e) {
                    System.out.println(e);
                }
            }
        }
        try {
            Class.forName("java.sql.NoSuchClass");
        } catch (ClassNotFoundException e) {
            e.printStackTrace(System.out);
        }
        System.out.println(Level.parse("WARNING").intValue() + " " + Level.INFO);
        System.out.println(new Timestamp(0).getNanos());
        Object[] values = {new Timestamp(0), Level.INFO, "文字", new OtherModules()};
        for (Object value : values) {
            try {
                System.out.println((java.sql.Date) value);
            } catch (ClassCastException e) {
                System.out.println(e.getMessage());
            }
        }
        try {
            Timestamp.valueOf("日時ではない");
        } catch (IllegalArgumentException e) {
            e.printStackTrace(System.out);
        }
        System.out.println(ServiceLoader.load(javax.tools.JavaCompiler.class).stream().count());
        System.out.println(ModuleLayer.boot().findModule("java.sql").get().getDescriptor().requires().size());
    }
}
