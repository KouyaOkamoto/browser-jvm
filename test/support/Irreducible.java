import java.lang.classfile.ClassFile;
import java.lang.constant.ClassDesc;
import java.lang.constant.ConstantDescs;
import java.lang.constant.MethodTypeDesc;
import java.nio.file.Path;

/** 入口が2つあるループを持つクラスを作る。引数: 出力先のファイル */
public class Irreducible {
    public static void main(String[] args) throws Exception {
        ClassDesc self = ClassDesc.of("IrreducibleLoop");
        MethodTypeDesc loopType = MethodTypeDesc.ofDescriptor("(II)J");
        ClassFile.of().buildTo(Path.of(args[0]), self, type -> type
            .withMethodBody("loop", loopType, ClassFile.ACC_STATIC, code -> {
                // if (a == 0) goto second; first: sum += 1; second: sum = sum * 3 + n; if (n-- > 0) goto first;
                var first = code.newLabel();
                var second = code.newLabel();
                var end = code.newLabel();
                code.lconst_0().lstore(2)
                    .iload(0).ifeq(second)
                    .labelBinding(first).lload(2).lconst_1().ladd().lstore(2)
                    .labelBinding(second).lload(2).ldc(3L).lmul().iload(1).i2l().ladd().lstore(2)
                    .iload(1).iinc(1, -1).ifle(end)
                    .iload(1).iconst_3().irem().ifeq(second)
                    .goto_(first)
                    .labelBinding(end).lload(2).lreturn();
            })
            .withMethodBody("main", MethodTypeDesc.ofDescriptor("([Ljava/lang/String;)V"),
                ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, code -> {
                    for (int a = 0; a < 2; a++) {
                        for (int n = 0; n < 12; n++) {
                            code.loadConstant(a).loadConstant(n).invokestatic(self, "loop", loopType)
                                .invokestatic(ClassDesc.of("TestOutput"), "print",
                                    MethodTypeDesc.of(ConstantDescs.CD_void, ConstantDescs.CD_long));
                        }
                    }
                    code.return_();
                }));
    }
}
