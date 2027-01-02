// 1つのクラスを、1つのWasmモジュールに変換する。

import {
  ACC_ABSTRACT,
  ACC_INTERFACE,
  ACC_NATIVE,
  ACC_STATIC,
  ACC_VARARGS,
  parseDescriptor,
  type ClassFile,
  type MemberRef,
  type Method,
} from "../classfile/parser.ts";
import { ModuleBuilder, op, t, type Bytes } from "../wasm/encoder.ts";
import { findField, Layouts, staticFields, type FindClass } from "./layout.ts";
import { translateMethod, UnimplementedError, VerifyError, type FieldAccess, type Linker, type TranslatedMethod } from "./method.ts";
import {
  CLASS,
  CLASS_FIELDS,
  defineSharedTypes,
  FUNCTIONS,
  HEADER_CLASS,
  HEADER_LOCK,
  kindOf,
  nullableClass,
  nullableObject,
  OBJECT,
  signOf,
  TARGET,
  TARGET_FIELDS,
  wasmType,
  type Kind,
} from "./types.ts";

/** ほかのメソッドへの参照。Wasmのコードは、配列の添字で実行時に問い合わせる */
export interface Reference extends MemberRef {
  isStatic: boolean;
}

export interface TranslatedClass {
  bytes: Uint8Array<ArrayBuffer>;
  references: Reference[];
  /** ほかのクラスの名前。referencesと同じように、添字で問い合わせる */
  classNames: string[];
  /** invokedynamicと、型の変わるnativeメソッドの呼び出し。中身は定数プールの番号 */
  callSites: number[];
  /** nativeメソッド。インポートのnativeの番号に対応する */
  natives: Method[];
  /** 変換できなかったメソッドや命令。そこまで進んだときに、この配列の添字を渡して失敗する */
  unimplemented: { method: Method; reason: string }[];
  /** 関数の番号から、元のメソッドへの対応 */
  functions: Map<number, TranslatedFunction>;
}

export interface TranslatedFunction {
  method: Method;
  /** 最初の命令の、モジュールの先頭からの位置 */
  start: number;
  /** startからの位置と、元の命令の位置を交互に並べたもの */
  positions: number[];
}

/** エクスポートする関数の名前。名前と型の組は、クラスの中で重ならない */
export const exportName = (method: { name: string; descriptor: string }): string => method.name + method.descriptor;
/** メソッドのほかにエクスポートする関数の名前。メソッドの名前とは重ならない */
export const STATICS = "statics";
export const STRING_CONSTANTS = "string constants";
export const ALLOCATE = "allocate";

/** Wasmのコードから呼ぶJavaScriptの関数。引数と結果の型。externrefの結果は、Wasmの側で動かすタスク */
const IMPORTS = {
  raise: [[t.i32], [t.externref]],
  raiseIndex: [[t.i32, t.i32], [t.externref]],
  raiseNegativeSize: [[t.i32], [t.externref]],
  raiseCast: [[t.i32, t.i32], [t.externref]],
  raiseStore: [[t.i32], [t.externref]],
  unimplemented: [[t.i32], []],
  remainder: [[t.f64, t.f64], [t.f64]],
  /** staticメソッドか、決まった相手を呼ぶメソッド */
  resolve: [[t.i32], [t.funcref]],
  /** 仮想メソッドの番号 */
  slot: [[t.i32], [t.i32]],
  /** インターフェースのメソッドを、オブジェクトのクラスの番号から探す */
  lookup: [[t.i32, t.i32], [t.funcref]],
  classOf: [[t.i32], [nullableClass]],
  /** ほかのクラスの初期化と、終わったか、staticフィールドの入れ物 */
  initialize: [[t.i32], [t.externref]],
  isInitialized: [[t.i32], [t.i32]],
  staticsOf: [[t.i32], [t.anyref]],
  /** 文字列の定数と、クラスを表すjava.lang.Classのオブジェクト */
  string: [[t.i32], [nullableObject]],
  mirror: [[t.i32], [nullableObject]],
  /** 数値を返すnativeメソッドの、タスクの結果 */
  intResult: [[t.externref], [t.i32]],
  longResult: [[t.externref], [t.i64]],
  floatResult: [[t.externref], [t.f32]],
  doubleResult: [[t.externref], [t.f64]],
  isSubclass: [[t.i32, t.i32], [t.i32]],
  canStore: [[t.i32, t.i32], [t.i32]],
  cloneArray: [[nullableObject], [nullableObject]],
  /** 多次元配列の長さを、外側から1つずつ渡す */
  pushDimension: [[t.i32], []],
  newMultiArray: [[t.i32], [nullableObject]],
  /** 定数を作るタスクと、callSitesの相手を決めるタスク。決まった後に、相手と追加の引数を聞く */
  constant: [[t.i32], [t.externref]],
  link: [[t.i32], [t.externref]],
  linkedMethod: [[t.i32], [t.funcref]],
  appendix: [[t.i32], [nullableObject]],
  /** メソッドハンドルが指すインターフェースのメソッドを、オブジェクトのクラスの番号から探す */
  lookupTarget: [[t.i32, t.i32], [t.funcref]],
} as const satisfies Record<string, readonly [readonly Bytes[], readonly Bytes[]]>;
export type ImportName = keyof typeof IMPORTS;
const TASK_RESULTS = { i: "intResult", l: "longResult", f: "floatResult", d: "doubleResult" } as const;

/** 中身をWasmの命令で書けるnativeメソッド。JavaScriptを通すと、NaNのビットが変わるおそれがある */
export const INTRINSICS: Record<string, Bytes> = {
  "java/lang/Float.floatToRawIntBits(F)I": op.i32ReinterpretF32,
  "java/lang/Float.intBitsToFloat(I)F": op.f32ReinterpretI32,
  "java/lang/Double.doubleToRawLongBits(D)J": op.i64ReinterpretF64,
  "java/lang/Double.longBitsToDouble(J)D": op.f64ReinterpretI64,
};

export const METHOD_HANDLE = "java/lang/invoke/MethodHandle";
/** その場でWasmの命令にする、MethodHandleのメソッド */
export const INLINE_CALLS = ["invokeBasic", "linkToStatic", "linkToSpecial", "linkToVirtual", "linkToInterface"];
/** INLINE_CALLSの、nativeメソッドとしてのキー */
export const INLINE_NATIVES = INLINE_CALLS.map((name) => `${METHOD_HANDLE}.${name}([Ljava/lang/Object;)Ljava/lang/Object;`);
/** 最初の値。初めて使うときに本当の値を入れる */
const ZERO: Record<Kind, number[]> = {
  i: op.i32Const(0), l: op.i64Const(0n), f: op.f32Const(0), d: op.f64Const(0n), a: op.refNull(OBJECT),
};

const classIdOf = (object: readonly number[]): number[] => [
  ...object, ...op.structGet(OBJECT, HEADER_CLASS), ...op.structGet(CLASS, CLASS_FIELDS.id),
];

export function translateClass(
  classFile: ClassFile,
  find: FindClass,
  options: { alwaysDispatch?: boolean; moduleName?: string } = {},
): TranslatedClass {
  return new ClassTranslator(classFile, find).translate(options);
}

class ClassTranslator implements Linker {
  readonly #file: ClassFile;
  readonly #find: FindClass;
  readonly #m = new ModuleBuilder();
  readonly #layouts: Layouts;
  readonly #functionTypes = new Map<string, number>();
  readonly #imports = {} as Record<ImportName, number>;
  readonly #references: Reference[] = [];
  readonly #classNames: string[] = [];
  readonly #callSites: number[] = [];
  readonly #natives: Method[];
  readonly #unimplemented: TranslatedClass["unimplemented"] = [];
  readonly #own = new Map<string, { method: Method; index: number }>();
  /** 変換した命令から呼ぶ、モジュールの中の小さな関数。メソッドの後に定義する */
  readonly #helpers: { type: number; locals: Bytes[]; body: number[] }[] = [];
  readonly #helperNumbers = new Map<string, number>();
  /** callLinkedの相手を入れるグローバル変数 */
  readonly #linkedGlobals = new Map<string, { plain: number; extended: number; appendix: number }>();
  readonly #firstHelper: number;
  /** タスクを動かすWasmの関数 (src/jvm/heap.ts) */
  readonly #run: number;
  /** JavaScriptの関数がタスクを投げるときの、例外の種類 */
  readonly #deferred: number;
  readonly thrown: number;
  readonly #nativeImports: number[];
  readonly #ownStatics: number;
  readonly stackLeft: number;

  constructor(file: ClassFile, find: FindClass) {
    this.#file = file;
    this.#find = find;
    const m = this.#m;
    defineSharedTypes(m);
    this.#layouts = new Layouts(m, find);
    this.thrown = m.importTag("jvm", "thrown", m.func([nullableObject], []));
    this.#deferred = m.importTag("jvm", "deferred", m.func([t.externref], []));
    for (const [name, [params, results]] of Object.entries(IMPORTS)) {
      this.#imports[name as ImportName] = m.importFunc("jvm", name, m.func(params, results));
    }
    this.#run = m.importFunc("jvm", "run", m.func([t.externref], [nullableObject]));
    this.#natives = file.methods.filter((method) => method.flags & ACC_NATIVE);
    this.#nativeImports = this.#natives.map((method, i) =>
      m.importFunc("native", String(i), this.#functionType(method.descriptor, (method.flags & ACC_STATIC) !== 0)),
    );
    let next = (this.#nativeImports.at(-1) ?? this.#run) + 1;
    for (const method of file.methods) {
      if (method.code || method.flags & ACC_NATIVE) this.#own.set(exportName(method), { method, index: next++ });
    }
    this.#firstHelper = next;
    this.stackLeft = m.importGlobal("jvm", "stackLeft", t.i32);
    this.#ownStatics = this.#defineStatics();
  }

  translate(options: { alwaysDispatch?: boolean; moduleName?: string }): TranslatedClass {
    const m = this.#m;
    m.name = options.moduleName ?? "";
    const positions: number[][] = [];
    for (const { method, index } of this.#own.values()) {
      let translated: TranslatedMethod;
      if (!method.code) translated = this.#translateNative(method);
      else {
        try {
          translated = translateMethod(this.#file, method, this, options);
        } catch (error) {
          if (!(error instanceof UnimplementedError)) throw error;
          translated = { locals: [], body: [...this.unimplemented(method, error.message), ...op.unreachable], positions: [] };
        }
      }
      positions.push(translated.positions);
      const type = this.#functionType(method.descriptor, (method.flags & ACC_STATIC) !== 0);
      if (m.define(type, translated.locals, translated.body) !== index) throw new Error("関数の番号がずれた");
      m.exportFunc(exportName(method), index);
    }
    m.exportFunc(STRING_CONSTANTS, this.#defineStringConstants());
    if (!(this.#file.flags & (ACC_INTERFACE | ACC_ABSTRACT))) m.exportFunc(ALLOCATE, this.#defineAllocator());
    m.exportFunc(STATICS, this.#helper("statics", [], [t.anyref], () => op.globalGet(this.#ownStatics)));
    for (const { type, locals, body } of this.#helpers) m.define(type, locals, body);
    const { bytes, codeStarts } = m.buildWithOffsets();
    const functions = new Map(
      [...this.#own.values()].map(({ method, index }, i) => [index, { method, start: codeStarts[i]!, positions: positions[i]! }]),
    );
    return {
      bytes,
      functions,
      references: this.#references,
      classNames: this.#classNames,
      callSites: this.#callSites,
      natives: this.#natives,
      unimplemented: this.#unimplemented,
    };
  }

  call(name: ImportName): number[] {
    return op.call(this.#imports[name]);
  }

  unimplemented(method: Method, reason: string): number[] {
    return [...op.i32Const(this.#unimplemented.push({ method, reason }) - 1), ...this.call("unimplemented")];
  }

  raise(task: readonly number[]): number[] {
    return [...task, ...op.call(this.#run), ...op.unreachable];
  }

  /** nativeメソッドの実装を呼ぶ関数。スタックトレースにも、この関数がメソッドとして出る */
  #translateNative(method: Method): TranslatedMethod {
    const intrinsic = INTRINSICS[`${this.#file.name}.${exportName(method)}`];
    if (intrinsic) return { locals: [], body: [...op.localGet(0), ...intrinsic], positions: [] };
    const { params, result } = parseDescriptor(method.descriptor);
    const all = [...(method.flags & ACC_STATIC ? [] : [nullableObject]), ...params.map((param) => wasmType[kindOf(param)])];
    const body = this.#callOut(this.#nativeImports[this.#natives.indexOf(method)]!, all, result);
    return { locals: [t.externref], body, positions: [] };
  }

  #functionType(descriptor: string, isStatic: boolean): number {
    const { params, result } = parseDescriptor(descriptor);
    return this.#typeOf(
      [...(isStatic ? [] : [nullableObject]), ...params.map((param) => wasmType[kindOf(param)])],
      result === "V" ? [] : [wasmType[kindOf(result)]],
    );
  }

  #typeOf(params: readonly Bytes[], results: readonly Bytes[]): number {
    const key = `${params.join(";")}>${results.join(";")}`;
    let type = this.#functionTypes.get(key);
    if (type === undefined) this.#functionTypes.set(key, (type = this.#m.func(params, results)));
    return type;
  }

  /** 同じ名前の関数は1度だけ作る。bodyは、番号が決まった後に呼ぶ */
  #helper(
    name: string,
    params: readonly Bytes[],
    results: readonly Bytes[],
    body: () => readonly number[],
    locals: Bytes[] = [],
  ): number {
    const known = this.#helperNumbers.get(name);
    if (known !== undefined) return known;
    const helper = { type: this.#typeOf(params, results), locals, body: [] as number[] };
    const number = this.#firstHelper + this.#helpers.push(helper) - 1;
    this.#helperNumbers.set(name, number);
    helper.body = [...body()];
    return number;
  }

  #classNumber(name: string): number {
    const known = this.#classNames.indexOf(name);
    return known >= 0 ? known : this.#classNames.push(name) - 1;
  }

  /** staticフィールドの入れ物を作る。数値の定数は、クラスの初期化より前から入っている */
  #defineStatics(): number {
    const type = this.#layouts.statics(this.#file);
    const values = staticFields(this.#file).map(({ descriptor, constantIndex }) => {
      const constant = constantIndex === undefined ? undefined : this.#file.constants.get(constantIndex);
      switch (kindOf(descriptor)) {
        case "i": return op.i32Const(constant?.tag === "int" ? constant.value : 0);
        case "l": return op.i64Const(constant?.tag === "long" ? constant.value : 0n);
        case "f": return op.f32Const(constant?.tag === "float" ? constant.bits : 0);
        case "d": return op.f64Const(constant?.tag === "double" ? constant.bits : 0n);
        case "a": return op.refNull(OBJECT);
      }
    });
    return this.#m.global(t.refNull(type), [...values.flat(), ...op.structNew(type)]);
  }

  /** 文字列の定数のstaticフィールドに値を入れる。初期化の始めに呼ぶ */
  #defineStringConstants(): number {
    return this.#helper("string constants", [], [], () =>
      staticFields(this.#file).flatMap(({ descriptor, constantIndex }, i) => {
        if (constantIndex === undefined || kindOf(descriptor) !== "a") return [];
        const constant = this.#file.constants.get(constantIndex);
        if (constant.tag !== "string") throw new VerifyError(`staticフィールドの定数の種類が正しくない: ${constant.tag}`);
        return [
          ...op.globalGet(this.#ownStatics),
          ...op.i32Const(constant.index), ...this.call("string"),
          ...op.structSet(this.#layouts.statics(this.#file), i),
        ];
      }),
    );
  }

  /** フィールドが初期値のオブジェクトを作る */
  #defineAllocator(): number {
    return this.#helper("allocate", [], [nullableObject], () => this.#allocate(this.#file.name), [nullableObject]);
  }

  #allocate(name: string): number[] {
    return [
      ...op.structNewDefault(this.#layouts.instance(this.#find(name)).type), ...op.localTee(0),
      ...this.classOf(name), ...op.structSet(OBJECT, HEADER_CLASS),
      ...op.localGet(0),
    ];
  }

  /**
   * JavaScriptの関数を呼ぶ。Javaのコードを動かす必要があれば、JavaScriptはタスクを投げて戻る。
   * それをここで捕まえて、間にJavaScriptを挟まずに動かす
   */
  #callOut(imported: number, params: readonly Bytes[], result: string): number[] {
    const kind = result === "V" ? undefined : kindOf(result);
    const task = params.length;
    return [
      ...op.blockResult(t.externref),
      ...op.tryTable(this.#deferred, 0, kind && wasmType[kind]),
      ...params.flatMap((_, i) => op.localGet(i)), ...op.call(imported),
      ...op.end, ...op.return, ...op.end,
      ...op.localTee(task), ...op.call(this.#run),
      ...(kind === "a" ? [] : op.drop),
      ...(kind && kind !== "a" ? [...op.localGet(task), ...this.call(TASK_RESULTS[kind])] : []),
    ];
  }

  /** クラスが初期化されていることを保証する。自分のクラスなら、コードが動いている時点で始まっている */
  #ensureInitialized(name: string): number[] {
    if (name === this.#file.name) return [];
    const number = this.#classNumber(name);
    return op.call(
      this.#helper(`initialize ${name}`, [], [], () => {
        const done = this.#m.global(t.i32, op.i32Const(0));
        return [
          ...op.globalGet(done), ...op.ifStart(), ...op.return, ...op.end,
          ...op.i32Const(number), ...this.call("initialize"), ...op.call(this.#run), ...op.drop,
          ...op.i32Const(number), ...this.call("isInitialized"), ...op.globalSet(done),
        ];
      }),
    );
  }

  classOf(name: string): number[] {
    return op.call(
      this.#helper(`class ${name}`, [], [nullableClass], () => {
        const cache = this.#m.global(nullableClass, op.refNull(CLASS));
        return [
          ...op.globalGet(cache), ...op.refIsNull,
          ...op.ifStart(), ...op.i32Const(this.#classNumber(name)), ...this.call("classOf"), ...op.globalSet(cache), ...op.end,
          ...op.globalGet(cache),
        ];
      }),
    );
  }

  newObject(name: string): number[] {
    this.#layouts.instance(this.#find(name));
    return op.call(
      this.#helper(
        `new ${name}`, [], [nullableObject],
        () => [
          ...this.#ensureInitialized(name),
          ...this.#allocate(name),
        ],
        [nullableObject],
      ),
    );
  }

  newMultiArray(name: string): number[] {
    return [
      ...op.i32Const(this.#classNumber(name)),
      ...op.call(
        this.#helper("new multi array", [t.i32], [nullableObject], () => this.#callOut(this.#imports.newMultiArray, [t.i32], "L"), [t.externref]),
      ),
    ];
  }

  /** 1度だけJavaScriptに問い合わせる参照。文字列とクラスのオブジェクトは、そのクラスの初期化が済んでいないと使えない */
  #cachedObject(name: string, className: string, query: () => number[]): number[] {
    return op.call(
      this.#helper(name, [], [nullableObject], () => {
        const cache = this.#m.global(nullableObject, op.refNull(OBJECT));
        return [
          ...op.globalGet(cache), ...op.refIsNull,
          ...op.ifStart(), ...this.#ensureInitialized(className), ...query(), ...op.globalSet(cache), ...op.end,
          ...op.globalGet(cache),
        ];
      }),
    );
  }

  stringConstant(utf8Index: number): number[] {
    return this.#cachedObject(`string ${utf8Index}`, "java/lang/String", () => [...op.i32Const(utf8Index), ...this.call("string")]);
  }

  classConstant(name: string): number[] {
    return this.#cachedObject(`mirror ${name}`, "java/lang/Class", () => [
      ...op.i32Const(this.#classNumber(name)), ...this.call("mirror"),
    ]);
  }

  computedConstant(index: number, kind: Kind): number[] {
    const type = wasmType[kind];
    return op.call(
      this.#helper(`constant ${index}`, [], [type], () => {
        const value = this.#m.global(type, ZERO[kind]);
        // nullも正しい値なので、済んだかどうかは別に覚える
        const done = this.#m.global(t.i32, op.i32Const(0));
        return [
          ...op.globalGet(done), ...op.i32Eqz,
          ...op.ifStart(),
          ...op.i32Const(index), ...this.call("constant"), ...op.localTee(0), ...op.call(this.#run),
          ...(kind === "a" ? [] : [...op.drop, ...op.localGet(0), ...this.call(TASK_RESULTS[kind])]), ...op.globalSet(value),
          ...op.i32Const(1), ...op.globalSet(done),
          ...op.end,
          ...op.globalGet(value),
        ];
      }, [t.externref]),
    );
  }

  polymorphic({ className, name }: MemberRef): "inline" | "linked" | undefined {
    if (className !== METHOD_HANDLE && className !== "java/lang/invoke/VarHandle") return undefined;
    // 名前が同じなら1つしかなく、Object[]を受け取ると宣言されている (JVM仕様 2.9.3)
    const isPolymorphic = this.#find(className).methods.some(
      (method) => method.name === name && method.flags & ACC_NATIVE && method.flags & ACC_VARARGS,
    );
    if (!isPolymorphic) return undefined;
    return className === METHOD_HANDLE && INLINE_CALLS.includes(name) ? "inline" : "linked";
  }

  #kindsType(kinds: readonly Kind[], result: string): number {
    return this.#typeOf(kinds.map((kind) => wasmType[kind]), result === "V" ? [] : [wasmType[kindOf(result)]]);
  }

  /** スタックの上のオブジェクトから、参照のフィールドを順にたどる */
  #follow(...path: [className: string, name: string, descriptor: string][]): number[] {
    return path.flatMap(([className, name, descriptor]) => {
      const { type, index } = this.field({ className, name, descriptor, isInterface: false }, false);
      return [...op.refCast(type), ...op.structGet(type, index)];
    });
  }

  callTarget(name: string, kinds: readonly Kind[], result: string, locals: readonly number[]): number[] {
    const isBasic = name === "invokeBasic";
    const count = isBasic ? locals.length : locals.length - 1;
    const type = this.#kindsType(kinds.slice(0, count), result);
    const member = (): number[] => [
      ...this.#follow(["java/lang/invoke/MemberName", "method", "Ljava/lang/invoke/ResolvedMethodName;"]),
      ...op.structGet(OBJECT, HEADER_LOCK), ...op.refCast(TARGET),
    ];
    const receiverClass = [...op.localGet(0), ...op.structGet(OBJECT, HEADER_CLASS)];
    const find = this.#helper(
      `target ${name}`, [nullableObject, nullableObject], [t.funcref],
      () => {
        const target = op.localGet(2);
        const form = isBasic
          ? this.#follow([METHOD_HANDLE, "form", "Ljava/lang/invoke/LambdaForm;"], ["java/lang/invoke/LambdaForm", "vmentry", "Ljava/lang/invoke/MemberName;"])
          : [];
        const start = [...op.localGet(1), ...form, ...member(), ...op.localSet(2)];
        if (name === "linkToVirtual") {
          return [
            ...start, ...receiverClass, ...op.structGet(CLASS, CLASS_FIELDS.methods),
            ...target, ...op.structGet(TARGET, TARGET_FIELDS.slot), ...op.arrayGet(FUNCTIONS),
          ];
        }
        if (name !== "linkToInterface") return [...start, ...target, ...op.structGet(TARGET, TARGET_FIELDS.method)];
        return [
          ...start,
          ...receiverClass, ...target, ...op.structGet(TARGET, TARGET_FIELDS.lastClass), ...op.refEq, ...op.i32Eqz,
          ...op.ifStart(),
          ...target, ...target, ...op.structGet(TARGET, TARGET_FIELDS.id), ...classIdOf(op.localGet(0)), ...this.call("lookupTarget"),
          ...op.structSet(TARGET, TARGET_FIELDS.lastMethod),
          ...target, ...receiverClass, ...op.structSet(TARGET, TARGET_FIELDS.lastClass),
          ...op.end,
          ...target, ...op.structGet(TARGET, TARGET_FIELDS.lastMethod),
        ];
      },
      [t.refNull(TARGET)],
    );
    const args = locals.slice(0, count).flatMap((local) => op.localGet(local));
    // linkToStaticの最初の引数は、オブジェクトとは限らない
    const receiver = name === "linkToStatic" ? op.refNull(OBJECT) : op.localGet(locals[0]!);
    const holder = op.localGet(isBasic ? locals[0]! : locals.at(-1)!);
    return [...args, ...receiver, ...holder, ...op.call(find), ...op.refCast(type), ...op.callRef(type)];
  }

  callLinked(site: string, constantIndex: number, kinds: readonly Kind[], result: string, locals: readonly number[]): number[] {
    const plainType = this.#kindsType(kinds, result);
    const extendedType = this.#kindsType([...kinds, "a"], result);
    // 追加の引数がなければplain、あればextendedだけに値が入る
    const known = this.#linkedGlobals.get(site);
    const globals = known ?? {
      plain: this.#m.global(t.refNull(plainType), op.refNull(plainType)),
      extended: this.#m.global(t.refNull(extendedType), op.refNull(extendedType)),
      appendix: this.#m.global(nullableObject, op.refNull(OBJECT)),
    };
    this.#linkedGlobals.set(site, globals);
    const { plain, extended, appendix } = globals;
    const link = this.#helper(`link ${site}`, [], [], () => {
      const number = op.i32Const(this.#callSites.push(constantIndex) - 1);
      const isMissing = (global: number) => [...op.globalGet(global), ...op.refIsNull];
      return [
        ...isMissing(plain), ...isMissing(extended), ...op.i32And, ...op.i32Eqz, ...op.ifStart(), ...op.return, ...op.end,
        ...number, ...this.call("link"), ...op.call(this.#run), ...op.drop,
        ...number, ...this.call("appendix"), ...op.globalSet(appendix),
        ...isMissing(appendix),
        ...op.ifStart(),
        ...number, ...this.call("linkedMethod"), ...op.refCast(plainType), ...op.globalSet(plain),
        ...op.else,
        ...number, ...this.call("linkedMethod"), ...op.refCast(extendedType), ...op.globalSet(extended),
        ...op.end,
      ];
    });
    const args = locals.flatMap((local) => op.localGet(local));
    return [
      ...op.call(link),
      ...op.globalGet(plain), ...op.refIsNull,
      ...op.ifStart(result === "V" ? undefined : wasmType[kindOf(result)]),
      ...args, ...op.globalGet(appendix), ...op.globalGet(extended), ...op.callRef(extendedType),
      ...op.else,
      ...args, ...op.globalGet(plain), ...op.callRef(plainType),
      ...op.end,
    ];
  }

  field(target: MemberRef, isStatic: boolean): FieldAccess {
    const found = findField(this.#find, target);
    if (!found) throw new UnimplementedError(`フィールド${target.className}.${target.name}が見つからない`);
    const { owner, field } = found;
    if (((field.flags & ACC_STATIC) !== 0) !== isStatic) throw new UnimplementedError(`staticかどうかが違うフィールド${target.name}`);
    const sign = signOf(field.descriptor);
    if (!isStatic) return { ...this.#layouts.instanceField(owner, field), sign, holder: [] };
    const type = this.#layouts.statics(owner);
    return { type, index: staticFields(owner).indexOf(field), sign, holder: this.#staticsOf(owner.name, type) };
  }

  #staticsOf(name: string, type: number): number[] {
    if (name === this.#file.name) return op.globalGet(this.#ownStatics);
    return op.call(
      this.#helper(`statics ${name}`, [], [t.refNull(type)], () => {
        const cache = this.#m.global(t.refNull(type), op.refNull(type));
        return [
          ...this.#ensureInitialized(name),
          ...op.globalGet(cache), ...op.refIsNull,
          ...op.ifStart(),
          ...op.i32Const(this.#classNumber(name)), ...this.call("staticsOf"), ...op.refCast(type), ...op.globalSet(cache),
          ...op.end,
          ...op.globalGet(cache),
        ];
      }),
    );
  }

  /** 決まった相手を呼ぶ。引数はすでにスタックにある */
  invokeDirect(target: MemberRef, isStatic: boolean): number[] {
    const own = target.className === this.#file.name ? this.#own.get(exportName(target)) : undefined;
    if (own && ((own.method.flags & ACC_STATIC) !== 0) === isStatic) return op.call(own.index);
    const type = this.#functionType(target.descriptor, isStatic);
    // 初回だけJavaScriptに問い合わせ、戻ってきてからWasmの中で呼ぶ。JavaScriptを挟んで呼ぶと、JSPIで中断できなくなるため
    const callee = this.#helper(`direct ${isStatic} ${target.className}.${exportName(target)}`, [], [t.refNull(type)], () => {
      const cache = this.#m.global(t.refNull(type), op.refNull(type));
      const reference = this.#references.push({ ...target, isStatic }) - 1;
      return [
        ...op.globalGet(cache), ...op.refIsNull,
        ...op.ifStart(), ...op.i32Const(reference), ...this.call("resolve"), ...op.refCast(type), ...op.globalSet(cache), ...op.end,
        ...op.globalGet(cache),
      ];
    });
    // staticメソッドは、宣言したクラスを初期化してから呼ぶ。どのクラスかは実行時に決まるので、resolveの側で確かめる
    return [...(isStatic ? this.#ensureInitialized(this.#declaringClass(target)) : []), ...op.call(callee), ...op.callRef(type)];
  }

  /** staticメソッドを宣言しているクラス。見つからなければ、呼び出したときのエラーに任せる */
  #declaringClass(target: MemberRef): string {
    for (let name: string | null = target.className; name !== null; ) {
      const file = this.#find(name);
      if (file.methods.some((m) => m.name === target.name && m.descriptor === target.descriptor)) return name;
      name = file.superName;
    }
    return target.className;
  }

  /** オブジェクトのクラスで決まる相手を呼ぶ。receiverはオブジェクトを読む命令で、引数はすでにスタックにある */
  invokeVirtual(target: MemberRef, receiver: readonly number[]): number[] {
    const type = this.#functionType(target.descriptor, false);
    const key = `${target.className}.${exportName(target)}`;
    const slot = this.#helper(`slot ${key}`, [], [t.i32], () => {
      const cache = this.#m.global(t.i32, op.i32Const(-1));
      const reference = this.#references.push({ ...target, isStatic: false }) - 1;
      return [
        ...op.globalGet(cache), ...op.i32Const(0), ...op.i32LtS,
        ...op.ifStart(), ...op.i32Const(reference), ...this.call("slot"), ...op.globalSet(cache), ...op.end,
        ...op.globalGet(cache),
      ];
    });
    return [
      ...receiver, ...op.structGet(OBJECT, HEADER_CLASS), ...op.structGet(CLASS, CLASS_FIELDS.methods),
      ...op.call(slot), ...op.arrayGet(FUNCTIONS), ...op.refCast(type), ...op.callRef(type),
    ];
  }

  invokeInterface(target: MemberRef, receiver: readonly number[]): number[] {
    const type = this.#functionType(target.descriptor, false);
    const find = this.#helper(
      `interface ${target.className}.${exportName(target)}`, [nullableObject], [t.refNull(type)],
      () => {
        const lastClass = this.#m.global(nullableClass, op.refNull(CLASS));
        const lastMethod = this.#m.global(t.refNull(type), op.refNull(type));
        const reference = this.#references.push({ ...target, isStatic: false }) - 1;
        return [
          ...op.localGet(0), ...op.structGet(OBJECT, HEADER_CLASS), ...op.localTee(1),
          ...op.globalGet(lastClass), ...op.refEq, ...op.i32Eqz,
          ...op.ifStart(),
          ...op.i32Const(reference), ...op.localGet(1), ...op.structGet(CLASS, CLASS_FIELDS.id), ...this.call("lookup"),
          ...op.refCast(type), ...op.globalSet(lastMethod),
          ...op.localGet(1), ...op.globalSet(lastClass),
          ...op.end,
          ...op.globalGet(lastMethod),
        ];
      },
      [nullableClass],
    );
    return [...receiver, ...op.call(find), ...op.callRef(type)];
  }

  /** nullではないオブジェクトがクラスのインスタンスかを調べる。最後に成功したクラスと失敗したクラスを覚える */
  isInstance(name: string): number[] {
    return op.call(
      this.#helper(
        `instance ${name}`, [nullableObject], [t.i32],
        () => {
          const yes = this.#m.global(nullableClass, op.refNull(CLASS));
          const no = this.#m.global(nullableClass, op.refNull(CLASS));
          const isLast = (cache: number) => [...op.localGet(1), ...op.globalGet(cache), ...op.refEq];
          return [
            ...op.localGet(0), ...op.structGet(OBJECT, HEADER_CLASS), ...op.localSet(1),
            ...isLast(yes), ...op.ifStart(), ...op.i32Const(1), ...op.return, ...op.end,
            ...isLast(no), ...op.ifStart(), ...op.i32Const(0), ...op.return, ...op.end,
            ...op.localGet(1), ...op.structGet(CLASS, CLASS_FIELDS.id), ...op.i32Const(this.#classNumber(name)),
            ...this.call("isSubclass"), ...op.localTee(2),
            ...op.ifStart(), ...op.localGet(1), ...op.globalSet(yes),
            ...op.else, ...op.localGet(1), ...op.globalSet(no), ...op.end,
            ...op.localGet(2),
          ];
        },
        [nullableClass, t.i32],
      ),
    );
  }

  raiseCast(name: string, object: readonly number[]): number[] {
    return this.raise([...classIdOf(object), ...op.i32Const(this.#classNumber(name)), ...this.call("raiseCast")]);
  }

  /** 配列と、入れる値 (nullではない) を受け取り、入れられなければ例外にする。最後に成功した組を覚える */
  checkStore(): number[] {
    return op.call(
      this.#helper("store", [nullableObject, nullableObject], [], () => {
        const array = this.#m.global(nullableClass, op.refNull(CLASS));
        const value = this.#m.global(nullableClass, op.refNull(CLASS));
        const classAt = (local: number) => [...op.localGet(local), ...op.structGet(OBJECT, HEADER_CLASS)];
        return [
          ...classAt(0), ...op.globalGet(array), ...op.refEq,
          ...classAt(1), ...op.globalGet(value), ...op.refEq, ...op.i32And,
          ...op.ifStart(), ...op.return, ...op.end,
          ...classIdOf(op.localGet(1)), ...classIdOf(op.localGet(0)), ...this.call("canStore"), ...op.i32Eqz,
          ...op.ifStart(), ...this.raise([...classIdOf(op.localGet(1)), ...this.call("raiseStore")]), ...op.end,
          ...classAt(0), ...op.globalSet(array),
          ...classAt(1), ...op.globalSet(value),
        ];
      }),
    );
  }
}
