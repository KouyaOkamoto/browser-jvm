public class Loaders {
    static class Loud {
        static { System.out.println("Loudの初期化"); }
        static void touch() {}
    }

    static class Custom extends ClassLoader {
        @Override
        public Class<?> loadClass(String name) throws ClassNotFoundException {
            System.out.println("loadClass " + name);
            return super.loadClass(name);
        }
    }

    public static void main(String[] args) throws Exception {
        ClassLoader loader = ClassLoader.getSystemClassLoader();
        System.out.println(loader.loadClass("Loaders") == Loaders.class);
        System.out.println(loader.loadClass("java.util.ArrayList") == java.util.ArrayList.class);
        Class<?> loud = loader.loadClass("Loaders$Loud");
        System.out.println(loud.getName());
        Loud.touch();
        System.out.println(Class.forName("Loaders", false, loader) == Loaders.class);
        System.out.println(Class.forName("java.lang.String", true, null) == String.class);
        // ほかでは使わないクラスを、初めてここで読み込む
        System.out.println(Class.forName("java.util.Stack", false, null).getSuperclass());
        try {
            Class.forName("Loaders", true, null);
        } catch (ClassNotFoundException e) {
            System.out.println(e);
        }
        Custom custom = new Custom();
        System.out.println(custom.loadClass("Loaders") == Loaders.class);
        System.out.println(custom.getParent() == loader);
    }
}
