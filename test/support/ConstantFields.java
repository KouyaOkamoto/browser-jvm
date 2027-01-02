import java.lang.classfile.ClassFile;
import java.lang.classfile.attribute.ConstantValueAttribute;
import java.lang.constant.ClassDesc;
import java.lang.constant.ConstantDesc;
import java.lang.constant.MethodTypeDesc;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 定数のフィールドをgetstaticで読むクラスConstantFieldsを作る。
 * javacは定数を埋め込むので、フィールドを読む命令を出さない。引数: 出力先のディレクトリ
 */
public class ConstantFields {
    public static void main(String[] args) throws Exception {
        ClassDesc self = ClassDesc.of("ConstantFields");
        Map<String, ConstantDesc> constants = new LinkedHashMap<>();
        constants.put("I", -7);
        constants.put("B", -100);
        constants.put("C", 0xfffe);
        constants.put("J", Long.MIN_VALUE + 1);
        constants.put("F", -0.0f);
        constants.put("D", Double.MIN_VALUE);
        ClassFile.of().buildTo(Path.of(args[0], "ConstantFields.class"), self, type -> {
            constants.forEach((kind, value) -> type.withField("f" + kind, ClassDesc.ofDescriptor(kind), field -> field
                .withFlags(ClassFile.ACC_STATIC | ClassFile.ACC_FINAL).with(ConstantValueAttribute.of(value))));
            type.withMethodBody("main", MethodTypeDesc.ofDescriptor("([Ljava/lang/String;)V"),
                ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, code -> {
                    for (String kind : constants.keySet()) {
                        String printed = "BC".contains(kind) ? "I" : kind;
                        code.getstatic(self, "f" + kind, ClassDesc.ofDescriptor(kind))
                            .invokestatic(ClassDesc.of("TestOutput"), "print", MethodTypeDesc.ofDescriptor("(" + printed + ")V"));
                    }
                    code.return_();
                });
        });
    }
}
