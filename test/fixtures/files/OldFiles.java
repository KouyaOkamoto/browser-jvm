import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Properties;
import java.util.Scanner;

/** java.ioのファイルの読み書き */
public class OldFiles {
    interface Check { Object run() throws Exception; }
    static File root;

    static void report(String title, Check check) {
        String text;
        try {
            text = String.valueOf(check.run());
        } catch (Exception e) {
            text = e.toString();
        }
        System.out.println(title + ": " + text.replace(root.getPath(), "ROOT"));
    }
    static String[] sorted(String[] names) {
        if (names != null) Arrays.sort(names);
        return names;
    }

    public static void main(String[] args) throws Exception {
        root = File.createTempFile("old", ".dir");
        report("一時ファイル", () -> root.isFile() + " " + root.length() + " " + root.delete() + " " + root.exists() + " " + root.mkdir() + " " + root.mkdir());
        File file = new File(root, "文字 a.txt");
        report("ないファイル", () -> new FileInputStream(file));
        report("ない親", () -> new FileOutputStream(new File(root, "no/such")));
        report("ディレクトリを読む", () -> new FileInputStream(root));
        report("ディレクトリに書く", () -> new FileOutputStream(root));
        report("親がファイル", () -> {
            File plain = new File(root, "plain");
            return plain.createNewFile() + " " + plain.createNewFile() + " " + new File(plain, "child").exists() + " " + new FileInputStream(new File(plain, "child"));
        });
        report("ない親に作る", () -> new File(root, "no/such").createNewFile());

        report("書く", () -> {
            try (var out = new FileOutputStream(file)) {
                out.write("一行目\n二行目\n".getBytes(StandardCharsets.UTF_8));
                out.write('x');
            }
            try (var out = new FileWriter(file, StandardCharsets.UTF_8, true)) { out.write("追加"); }
            return file.length() + " " + file.isFile() + " " + file.isDirectory() + " " + file.canRead() + " " + file.canWrite() + " " + file.canExecute();
        });
        report("読む", () -> {
            try (var in = new FileInputStream(file)) {
                String text = in.available() + " " + in.read() + " " + in.skip(8) + " " + in.available() + " ";
                byte[] bytes = new byte[100];
                int count = in.read(bytes, 2, 50);
                return text + count + " " + new String(bytes, 2, count, StandardCharsets.UTF_8) + " " + in.read() + " " + in.read(bytes) + " " + in.read(new byte[0]) + " " + in.available();
            }
        });
        report("終わりを越えて飛ばす", () -> {
            try (var in = new FileInputStream(file)) { return in.skip(1000) + " " + in.available() + " " + in.read(); }
        });
        report("範囲の外", () -> { try (var in = new FileInputStream(file)) { return in.read(new byte[2], 1, 2); } });
        report("閉じた後", () -> { var in = new FileInputStream(file); in.close(); in.close(); return in.read(); });
        report("行で読む", () -> { try (var in = new BufferedReader(new FileReader(file))) { return in.lines().toList(); } });
        report("Scanner", () -> { try (var in = new Scanner(file)) { return in.nextLine() + in.hasNextLine(); } });

        report("RandomAccessFile", () -> {
            try (var random = new RandomAccessFile(new File(root, "random"), "rw")) {
                random.writeInt(0x01020304);
                random.writeUTF("文字");
                random.seek(20);
                random.write(9);
                String text = random.length() + " " + random.getFilePointer();
                random.seek(1);
                text += " " + random.read() + " " + random.readUnsignedByte() + " " + random.skipBytes(100) + " " + random.read();
                random.setLength(6);
                text += " " + random.length() + " " + random.getFilePointer();
                random.setLength(8);
                random.seek(0);
                byte[] all = new byte[8];
                random.readFully(all);
                return text + Arrays.toString(all) + random.getFilePointer();
            }
        });
        report("読むだけ", () -> { try (var random = new RandomAccessFile(file, "r")) { random.write(1); return "書けた"; } });
        report("読むだけで長さを変える", () -> { try (var random = new RandomAccessFile(file, "r")) { random.setLength(1); return "変えられた"; } });
        report("ないファイルを読むだけ", () -> new RandomAccessFile(new File(root, "none"), "r"));

        report("一覧", () -> Arrays.toString(sorted(root.list())) + " " + Arrays.toString(file.list()) + " " + root.listFiles().length);
        report("深いディレクトリ", () -> new File(root, "a/b").mkdir() + " " + new File(root, "a/b/c").mkdirs() + " " + new File(root, "a").delete());
        report("名前を変える", () -> file.renameTo(new File(root, "a/b/改名")) + " " + file.exists() + " " + file.renameTo(new File(root, "x")) + " "
            + new File(root, "a").renameTo(new File(root, "a/b/内側")) + " " + new File(root, "a/b/改名").length());
        report("正規化", () -> new File(root, "a/./b/../b//c/../../a/no/../x").getCanonicalPath());
        report("空の名前", () -> new File("").exists() + " " + new File("").isDirectory() + " " + new File(".").isDirectory() + " " + new File(new File("").getAbsolutePath()).isDirectory());
        report("時刻", () -> {
            File renamed = new File(root, "a/b/改名");
            boolean isNew = Math.abs(System.currentTimeMillis() - renamed.lastModified()) < 60_000;
            return isNew + " " + renamed.setLastModified(1234567890123L) + " " + renamed.lastModified() + " " + new File(root, "none").lastModified();
        });
        report("許可", () -> {
            File script = new File(root, "script");
            script.createNewFile();
            return script.canExecute() + " " + script.setExecutable(true) + " " + script.canExecute() + " " + script.setReadOnly() + " " + new File(root, "none").setReadOnly();
        });
        report("Properties", () -> {
            var properties = new Properties();
            properties.setProperty("鍵", "値 = :");
            File saved = new File(root, "p.properties");
            try (var out = new FileOutputStream(saved)) { properties.store(out, null); }
            var loaded = new Properties();
            try (var in = new FileInputStream(saved)) { loaded.load(in); }
            return loaded;
        });
        report("直列化", () -> {
            File saved = new File(root, "object");
            try (var out = new ObjectOutputStream(new FileOutputStream(saved))) { out.writeObject(new java.util.ArrayList<>(java.util.List.of(1, "二", 3.0))); }
            try (var in = new ObjectInputStream(new FileInputStream(saved))) { return in.readObject(); }
        });
        report("標準入力", () -> System.in.read() + " " + System.in.available());
        delete(root);
        report("消した後", () -> root.exists() + " " + root.delete() + " " + Arrays.toString(root.list()));
    }

    static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        if (!file.delete()) System.out.println("消せない: " + file);
    }
}
