import java.lang.classfile.ClassFile;
import java.lang.classfile.CodeBuilder;
import java.lang.classfile.Opcode;
import java.lang.classfile.instruction.StackInstruction;
import java.lang.constant.ClassDesc;
import java.lang.constant.MethodTypeDesc;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * スタックを入れ替える命令を、使える型の組み合わせすべてで使うクラスStackOperationsと、
 * スタックに積みすぎるクラスDeepStackを作る。引数: 出力先のディレクトリ
 */
public class StackOperations {
    /** 命令と、使える大きさの並び (1はintかfloat、2はlongかdouble)。右端がスタックの一番上 */
    record Form(Opcode opcode, int... sizes) {}

    static final List<Form> FORMS = List.of(
        new Form(Opcode.POP, 1), new Form(Opcode.POP2, 1, 1), new Form(Opcode.POP2, 2),
        new Form(Opcode.SWAP, 1, 1),
        new Form(Opcode.DUP, 1), new Form(Opcode.DUP_X1, 1, 1),
        new Form(Opcode.DUP_X2, 1, 1, 1), new Form(Opcode.DUP_X2, 2, 1),
        new Form(Opcode.DUP2, 1, 1), new Form(Opcode.DUP2, 2),
        new Form(Opcode.DUP2_X1, 1, 1, 1), new Form(Opcode.DUP2_X1, 1, 2),
        new Form(Opcode.DUP2_X2, 1, 1, 1, 1), new Form(Opcode.DUP2_X2, 1, 1, 2),
        new Form(Opcode.DUP2_X2, 2, 1, 1), new Form(Opcode.DUP2_X2, 2, 2));

    public static void main(String[] args) throws Exception {
        write(Path.of(args[0], "StackOperations.class"), "StackOperations", StackOperations::useAll);
        write(Path.of(args[0], "DeepStack.class"), "DeepStack", code -> {
            var end = code.newLabel();
            for (int i = 0; i < 31_000; i++) code.iconst_0();
            code.iconst_0().ifeq(end).nop().labelBinding(end);
            for (int i = 0; i < 31_000; i++) code.pop();
            code.return_();
        });
    }

    static void write(Path file, String name, java.util.function.Consumer<CodeBuilder> body) throws Exception {
        ClassFile.of().buildTo(file, ClassDesc.of(name), type -> type.withMethodBody(
            "main", MethodTypeDesc.ofDescriptor("([Ljava/lang/String;)V"),
            ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, body));
    }

    static void useAll(CodeBuilder code) {
        for (Form form : FORMS) {
            int count = form.sizes.length;
            for (int choice = 0; choice < 1 << count; choice++) {
                List<Character> stack = new ArrayList<>();
                for (int i = 0; i < count; i++) {
                    boolean second = (choice >> i & 1) != 0;
                    char kind = form.sizes[i] == 1 ? (second ? 'F' : 'I') : (second ? 'D' : 'J');
                    switch (kind) {
                        case 'I' -> code.loadConstant(i + 1);
                        case 'F' -> code.loadConstant(i + 1.5f);
                        case 'J' -> code.loadConstant(i + 1L);
                        default -> code.loadConstant(i + 1.5);
                    }
                    stack.add(kind);
                }
                code.with(StackInstruction.of(form.opcode));
                apply(form.opcode, stack);
                for (char kind : stack.reversed()) {
                    code.invokestatic(ClassDesc.of("TestOutput"), "print", MethodTypeDesc.ofDescriptor("(" + kind + ")V"));
                }
            }
        }
        code.return_();
    }

    /** 命令の後の型の並び。値が正しいかは、本物のJavaと比べて確かめる */
    static void apply(Opcode opcode, List<Character> stack) {
        switch (opcode) {
            case POP -> take(stack, 1);
            case POP2 -> take(stack, 2);
            case SWAP -> {
                var top = take(stack, 1);
                var under = take(stack, 1);
                stack.addAll(top);
                stack.addAll(under);
            }
            default -> {
                String name = opcode.name();
                var copied = take(stack, name.startsWith("DUP2") ? 2 : 1);
                var skipped = take(stack, name.endsWith("X1") ? 1 : name.endsWith("X2") ? 2 : 0);
                stack.addAll(copied);
                stack.addAll(skipped);
                stack.addAll(copied);
            }
        }
    }

    static List<Character> take(List<Character> stack, int size) {
        List<Character> taken = new ArrayList<>();
        while (size > 0) {
            char kind = stack.removeLast();
            taken.addFirst(kind);
            size -= kind == 'J' || kind == 'D' ? 2 : 1;
        }
        return taken;
    }
}
