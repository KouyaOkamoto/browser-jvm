import java.lang.classfile.ClassFile;
import java.lang.classfile.CodeBuilder;
import java.lang.constant.*;
import java.nio.file.Files;
import java.nio.file.Path;
import static java.lang.constant.ConstantDescs.*;

/** javacが作らない形のinvokedynamicと定数を使うclassファイルを作る。引数は出力先。ブートストラップメソッドはBootstrapMethodsにある */
public class DynamicCalls {
    static final ClassDesc OWNER = ClassDesc.of("BootstrapMethods");

    static DynamicConstantDesc<?> constant(String name, ClassDesc type, ConstantDesc... args) {
        ClassDesc[] params = new ClassDesc[args.length];
        for (int i = 0; i < args.length; i++) params[i] = CD_Object;
        return DynamicConstantDesc.ofNamed(ofConstantBootstrap(OWNER, "constant", CD_Object, CD_Object.arrayType()), name, type, args);
    }
    static void print(CodeBuilder b, ClassDesc type) {
        b.invokestatic(OWNER, "print", MethodTypeDesc.of(CD_void, type));
    }

    public static void main(String[] args) throws Exception {
        DirectMethodHandleDesc site = ofCallsiteBootstrap(OWNER, "site", ClassDesc.of("java.lang.invoke.CallSite"));
        DirectMethodHandleDesc failing = ofCallsiteBootstrap(OWNER, "failing", ClassDesc.of("java.lang.invoke.CallSite"));
        byte[] bytes = ClassFile.of().build(ClassDesc.of("DynamicCallsMain"), c -> c
            .withMethodBody("main", MethodTypeDesc.of(CD_void, CD_String.arrayType()), ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, b -> {
                // 同じ定数は1度だけ作る
                for (int i = 0; i < 2; i++) print(b.loadConstant(constant("int", CD_int, 1, 2L, 3.5f, 4.5, "五")), CD_int);
                print(b.loadConstant(constant("long", CD_long)), CD_long);
                print(b.loadConstant(constant("float", CD_float)), CD_float);
                print(b.loadConstant(constant("double", CD_double)), CD_double);
                print(b.loadConstant(constant("char", CD_char)), CD_char);
                print(b.loadConstant(constant("boolean", CD_boolean)), CD_boolean);
                for (int i = 0; i < 2; i++) print(b.loadConstant(constant("null", CD_Object)), CD_Object);
                print(b.loadConstant(constant("outer", CD_String, constant("inner", CD_String), CD_String, MethodTypeDesc.of(CD_int, CD_long))), CD_Object);
                print(b.loadConstant(MethodTypeDesc.of(CD_int, CD_String.arrayType(), CD_double)), CD_Object);
                print(b.loadConstant(MethodHandleDesc.ofMethod(DirectMethodHandleDesc.Kind.VIRTUAL, CD_String, "length", MethodTypeDesc.of(CD_int))), CD_Object);
                // 同じ定数を使っていても、命令ごとに結び付ける
                for (int i = 0; i < 2; i++) print(b.invokedynamic(DynamicCallSiteDesc.of(site, "call", MethodTypeDesc.of(CD_int))), CD_int);
                b.return_();
            })
            .withMethodBody("fail", MethodTypeDesc.of(CD_void), ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, b -> b
                .invokedynamic(DynamicCallSiteDesc.of(failing, "fail", MethodTypeDesc.of(CD_void))).return_())
            .withMethodBody("failAgain", MethodTypeDesc.of(CD_void), ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, b -> b
                .invokedynamic(DynamicCallSiteDesc.of(failing, "failAgain", MethodTypeDesc.of(CD_void))).return_())
            .withMethodBody("failConstant", MethodTypeDesc.of(CD_void), ClassFile.ACC_PUBLIC | ClassFile.ACC_STATIC, b -> {
                print(b.loadConstant(constant("wrong", CD_int)), CD_int);
                b.return_();
            }));
        Files.write(Path.of(args[0]), bytes);
    }
}
