import java.io.BufferedOutputStream;
import java.io.DataOutputStream;
import java.io.PrintStream;
import java.lang.classfile.ClassFile;
import java.lang.classfile.ClassModel;
import java.lang.classfile.Attributes;
import java.lang.classfile.MethodModel;
import java.lang.classfile.attribute.CodeAttribute;
import java.lang.classfile.attribute.StackMapFrameInfo;
import java.lang.classfile.attribute.StackMapFrameInfo.ObjectVerificationTypeInfo;
import java.lang.classfile.attribute.StackMapFrameInfo.UninitializedVerificationTypeInfo;
import java.lang.classfile.attribute.StackMapFrameInfo.VerificationTypeInfo;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * java.baseの全クラスについて、classファイルの中身と、標準のClassFile APIで読んだ結果を書き出す。
 * 引数: classファイルを続けて書くファイル (長さ4バイト + 中身)、結果のファイル
 */
public class DumpClasses {
    public static void main(String[] args) throws Exception {
        List<Path> classes;
        try (var files = Files.walk(FileSystems.getFileSystem(URI.create("jrt:/")).getPath("/modules/java.base"))) {
            classes = files.filter(path -> path.toString().endsWith(".class")).sorted().toList();
        }
        try (var binary = new DataOutputStream(new BufferedOutputStream(Files.newOutputStream(Path.of(args[0]))));
             var text = new PrintStream(new BufferedOutputStream(Files.newOutputStream(Path.of(args[1]))), false, StandardCharsets.UTF_8)) {
            for (Path path : classes) {
                byte[] bytes = Files.readAllBytes(path);
                binary.writeInt(bytes.length);
                binary.write(bytes);
                dump(ClassFile.of().parse(bytes), text);
            }
        }
    }

    private static void dump(ClassModel model, PrintStream out) {
        out.print("class " + model.majorVersion() + "." + model.minorVersion() + " " + model.flags().flagsMask() + " "
            + model.thisClass().asInternalName() + " " + model.superclass().map(c -> c.asInternalName()).orElse("-"));
        for (var type : model.interfaces()) out.print(" " + type.asInternalName());
        out.print("\n");
        for (var field : model.fields()) {
            out.print("field " + field.flags().flagsMask() + " " + field.fieldName().stringValue() + " "
                + field.fieldType().stringValue() + "\n");
        }
        for (MethodModel method : model.methods()) {
            out.print("method " + method.flags().flagsMask() + " " + method.methodName().stringValue() + " "
                + method.methodType().stringValue());
            method.findAttribute(Attributes.code()).ifPresent(code -> dump(code, out));
            out.print("\n");
        }
    }

    private static void dump(CodeAttribute code, PrintStream out) {
        out.print(" " + code.maxStack() + " " + code.maxLocals() + " " + code.codeLength());
        for (var handler : code.exceptionHandlers()) {
            out.print(" x" + code.labelToBci(handler.tryStart()) + "," + code.labelToBci(handler.tryEnd()) + ","
                + code.labelToBci(handler.handler()) + ","
                + handler.catchType().map(c -> c.asInternalName()).orElse("-"));
        }
        code.findAttribute(Attributes.stackMapTable()).ifPresent(table -> {
            for (StackMapFrameInfo frame : table.entries()) {
                out.print(" @" + code.labelToBci(frame.target()));
                for (var type : frame.locals()) out.print("," + name(type, code));
                out.print("|");
                for (var type : frame.stack()) out.print("," + name(type, code));
            }
        });
    }

    private static String name(VerificationTypeInfo type, CodeAttribute code) {
        return switch (type) {
            case ObjectVerificationTypeInfo object -> "L" + object.className().asInternalName();
            case UninitializedVerificationTypeInfo created -> "new" + code.labelToBci(created.newTarget());
            case StackMapFrameInfo.SimpleVerificationTypeInfo simple -> String.valueOf(simple.tag());
        };
    }
}
