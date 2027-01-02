// 1つのクラスを、1つのWasmモジュールに変換する。

import {
  ACC_STATIC,
  ACC_SYNCHRONIZED,
  parseDescriptor,
  type ClassFile,
  type MemberRef,
  type Method,
} from "../classfile/parser.ts";
import { ModuleBuilder, op, t } from "../wasm/encoder.ts";
import { kindOf, translateMethod, UnimplementedError, wasmType, type Linker } from "./method.ts";

export interface TranslatedClass {
  bytes: Uint8Array<ArrayBuffer>;
  /** ほかから呼び出すメソッド。Wasmのコードは、この配列の添字で実行時に問い合わせる */
  references: MemberRef[];
  /** 変換できなかったメソッド。呼ばれたときに、この配列の添字を渡して失敗する */
  unimplemented: { method: Method; reason: string }[];
}

/** エクスポートする関数の名前。名前と型の組は、クラスの中で重ならない */
export const exportName = (method: { name: string; descriptor: string }): string => method.name + method.descriptor;

export function functionType(m: ModuleBuilder, descriptor: string): number {
  const { params, result } = parseDescriptor(descriptor);
  return m.func(
    params.map((param) => wasmType[kindOf(param)]),
    result === "V" ? [] : [wasmType[kindOf(result)]],
  );
}

export function translateClass(classFile: ClassFile, options: { alwaysDispatch?: boolean } = {}): TranslatedClass {
  const m = new ModuleBuilder();
  const types = new Map<string, number>();
  const typeOf = (descriptor: string): number => {
    let type = types.get(descriptor);
    if (type === undefined) types.set(descriptor, (type = functionType(m, descriptor)));
    return type;
  };

  const takesNumber = m.func([t.i32], []);
  const raise = m.importFunc("jvm", "raise", takesNumber);
  const unimplementedCall = m.importFunc("jvm", "unimplemented", takesNumber);
  const resolve = m.importFunc("jvm", "resolve", m.func([t.i32], [t.funcref]));
  const remainder = m.importFunc("jvm", "remainder", m.func([t.f64, t.f64], [t.f64]));
  const stackLeft = m.importGlobal("jvm", "stackLeft", t.i32);
  const firstFunction = remainder + 1;

  const methods = classFile.methods.filter((method) => method.code && method.flags & ACC_STATIC);
  const ownFunctions = new Map(methods.map((method, i) => [exportName(method), firstFunction + i]));
  const references: MemberRef[] = [];
  const callees = new Map<string, number[]>();

  /**
   * 呼び出す関数の参照を変数に持つ。初回だけJavaScriptに問い合わせ、戻ってきてからWasmの中で呼ぶ。
   * JavaScriptを挟んで呼ぶと、JSPIで中断できなくなるため
   */
  const callThroughReference = (target: MemberRef): number[] => {
    const key = `${target.className}.${exportName(target)}`;
    let call = callees.get(key);
    if (!call) {
      const type = typeOf(target.descriptor);
      const callee = m.global(t.refNull(type), op.refNull(type));
      call = [
        ...op.globalGet(callee), ...op.refIsNull,
        ...op.ifStart(),
        ...op.i32Const(references.length), ...op.call(resolve), ...op.refCast(type), ...op.globalSet(callee),
        ...op.end,
        ...op.globalGet(callee), ...op.callRef(type),
      ];
      references.push(target);
      callees.set(key, call);
    }
    return call;
  };
  const linker: Linker = {
    raise,
    remainder,
    stackLeft,
    invokeStatic: (target) => {
      const own = target.className === classFile.name ? ownFunctions.get(exportName(target)) : undefined;
      return own === undefined ? callThroughReference(target) : op.call(own);
    },
  };

  const unimplemented: TranslatedClass["unimplemented"] = [];
  for (const method of methods) {
    let translated;
    try {
      if (method.flags & ACC_SYNCHRONIZED) throw new UnimplementedError("synchronizedのメソッド");
      translated = translateMethod(classFile, method, linker, options);
    } catch (error) {
      if (!(error instanceof UnimplementedError)) throw error;
      const call = [...op.i32Const(unimplemented.length), ...op.call(unimplementedCall), ...op.unreachable];
      translated = { locals: [], body: call };
      unimplemented.push({ method, reason: error.message });
    }
    m.exportFunc(exportName(method), m.define(typeOf(method.descriptor), translated.locals, translated.body));
  }
  return { bytes: m.build(), references, unimplemented };
}
