import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** java.nio.fileのファイルの読み書き */
public class NewFiles {
    interface Check { Object run() throws Exception; }
    static Path root;

    static void report(String title, Check check) {
        String text;
        try {
            text = String.valueOf(check.run());
        } catch (Exception e) {
            text = e.toString();
        }
        System.out.println(title + ": " + text.replace(root.toString(), "ROOT"));
    }
    static List<String> names(Path directory) throws IOException {
        try (var paths = Files.list(directory)) { return paths.map(each -> each.getFileName().toString()).sorted().toList(); }
    }

    public static void main(String[] args) throws Exception {
        root = Files.createTempDirectory("new");
        Path text = root.resolve("文字.txt");
        report("文字列", () -> Files.writeString(text, "一行目\n二行目\n") + " " + Files.readString(text).length() + " " + Files.readAllLines(text) + " " + Files.size(text));
        report("追加", () -> { Files.writeString(text, "三行目", StandardOpenOption.APPEND); try (var lines = Files.lines(text)) { return lines.count(); } });
        report("作り直さない", () -> Files.writeString(text, "", StandardOpenOption.CREATE_NEW));
        report("ないファイル", () -> Files.readString(root.resolve("none")));
        report("ない親", () -> Files.writeString(root.resolve("no/such"), ""));
        report("ディレクトリを読む", () -> Files.readAllBytes(root));
        report("親がファイル", () -> Files.readString(text.resolve("child")));
        report("ディレクトリ", () -> Files.createDirectory(root.resolve("d")) + " " + Files.createDirectories(root.resolve("d/e/f")) + " " + Files.createDirectory(root.resolve("d")));
        report("空でない", () -> { Files.delete(root.resolve("d")); return "消えた"; });
        report("ないものを消す", () -> { System.out.println(Files.deleteIfExists(root.resolve("none"))); Files.delete(root.resolve("none")); return "消えた"; });
        report("写す", () -> Files.copy(text, root.resolve("d/copy")) + " " + Files.mismatch(text, root.resolve("d/copy")) + " " + Files.copy(text, root.resolve("d/copy")));
        report("上書きして写す", () -> Files.copy(text, root.resolve("d/copy"), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.COPY_ATTRIBUTES));
        report("移す", () -> Files.move(root.resolve("d/copy"), root.resolve("d/moved")) + " " + names(root.resolve("d")) + " " + Files.move(text, root.resolve("d/moved")));
        report("まとめて移す", () -> Files.move(root.resolve("d/moved"), root.resolve("d/e/moved"), StandardCopyOption.ATOMIC_MOVE) + " " + Files.exists(root.resolve("d/moved")));
        report("たどる", () -> { try (var paths = Files.walk(root)) { return paths.map(each -> root.relativize(each).toString()).sorted().toList(); } });
        report("glob", () -> {
            var found = new ArrayList<String>();
            try (var stream = Files.newDirectoryStream(root, "*.{txt,md}")) { for (Path each : stream) found.add(each.getFileName().toString()); }
            return found;
        });
        report("一覧にできない", () -> names(text));
        report("属性", () -> {
            var attributes = Files.readAttributes(text, BasicFileAttributes.class);
            return attributes.isRegularFile() + " " + attributes.isDirectory() + " " + attributes.isSymbolicLink() + " " + attributes.isOther() + " " + attributes.size()
                + " " + attributes.fileKey().equals(Files.readAttributes(text, BasicFileAttributes.class).fileKey()) + " " + attributes.fileKey().equals(Files.readAttributes(root, BasicFileAttributes.class).fileKey());
        });
        report("時刻", () -> Files.setLastModifiedTime(text, FileTime.fromMillis(1234567890123L)) + " " + Files.getLastModifiedTime(text));
        report("許可", () -> Files.setPosixFilePermissions(text, PosixFilePermissions.fromString("rwxr-x---")) + " " + PosixFilePermissions.toString(Files.getPosixFilePermissions(text))
            + " " + Files.isExecutable(text) + " " + Files.isReadable(text) + " " + Files.isWritable(text) + " " + Files.isHidden(root.resolve(".x")));
        report("リンク", () -> {
            Path link = Files.createSymbolicLink(root.resolve("link"), Path.of("文字.txt"));
            return Files.isSymbolicLink(link) + " " + Files.readSymbolicLink(link) + " " + link.toRealPath() + " " + Files.isSameFile(link, text) + " " + Files.size(link)
                + " " + Files.readAttributes(link, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isSymbolicLink() + " " + new java.io.File(link.toString()).getCanonicalPath();
        });
        report("切れたリンク", () -> {
            Path link = Files.createSymbolicLink(root.resolve("broken"), Path.of("none"));
            return Files.exists(link) + " " + Files.exists(link, LinkOption.NOFOLLOW_LINKS) + " " + link.toRealPath();
        });
        report("回るリンク", () -> {
            Path link = Files.createSymbolicLink(root.resolve("loop"), Path.of("loop"));
            return Files.readString(link);
        });
        report("別の名前", () -> {
            Path hard = Files.createLink(root.resolve("hard"), text);
            Files.writeString(hard, "共有");
            return Files.readString(text) + " " + Files.isSameFile(hard, text);
        });
        report("実際のパス", () -> root.resolve("d/../d/./e").toRealPath() + " " + root.resolve("none").toRealPath());
        report("FileChannel", () -> {
            try (var channel = FileChannel.open(root.resolve("channel"), StandardOpenOption.CREATE, StandardOpenOption.READ, StandardOpenOption.WRITE)) {
                String log = "" + channel.write(StandardCharsets.UTF_8.encode("0123456789")) + channel.position();
                channel.write(ByteBuffer.wrap(new byte[] {'a', 'b'}), 3);
                log += " " + channel.write(new ByteBuffer[] {ByteBuffer.wrap(new byte[] {'x'}), ByteBuffer.allocateDirect(0), ByteBuffer.wrap(new byte[] {'y', 'z'})});
                ByteBuffer buffer = ByteBuffer.allocateDirect(20);
                log += " " + channel.read(buffer, 1) + " " + StandardCharsets.UTF_8.decode(buffer.flip());
                channel.truncate(5).position(2);
                ByteBuffer heap = ByteBuffer.allocate(9);
                log += " " + channel.size() + " " + channel.read(heap) + " " + channel.read(heap) + " " + new String(heap.array(), 0, heap.position());
                channel.force(true);
                try (var lock = channel.lock()) { log += " " + lock.isValid(); }
                return log;
            }
        });
        report("読むだけのchannel", () -> { try (var channel = FileChannel.open(text)) { return channel.write(ByteBuffer.allocate(1)); } });
        report("transferTo", () -> {
            try (var from = FileChannel.open(text); var to = FileChannel.open(root.resolve("transferred"), StandardOpenOption.CREATE, StandardOpenOption.WRITE)) {
                return from.transferTo(3, 100, to) + " " + to.size() + " " + to.transferFrom(from, 1, 2) + " " + to.size();
            }
        });
        report("消えるファイル", () -> {
            Path path = root.resolve("gone");
            try (var out = Files.newOutputStream(path, StandardOpenOption.CREATE, StandardOpenOption.DELETE_ON_CLOSE)) { out.write(1); }
            return Files.exists(path);
        });
        report("資源", () -> NewFiles.class.getResource("NoSuchResource") + " " + NewFiles.class.getResourceAsStream("NewFiles.class").readAllBytes().length
            + " " + NewFiles.class.getResource("NewFiles.class").toString().replaceAll("file:.*/", "file:/"));
        report("URL", () -> { try (var in = text.toUri().toURL().openStream()) { return new String(in.readAllBytes(), StandardCharsets.UTF_8); } });
        try (var paths = Files.walk(root)) { for (Path each : paths.sorted(Comparator.reverseOrder()).toList()) Files.delete(each); }
        report("消した後", () -> Files.exists(root) + " " + Files.notExists(root));
    }
}
