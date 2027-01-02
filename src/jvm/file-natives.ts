// ファイルのnativeメソッド。java.ioとjava.nio.fileを、メモリ上のファイルシステムにつなぐ。

import { errorMessage, FileError, KIND, OPEN, USER_ID, type FileSystem, type Node } from "./files.ts";
import type { JavaObject } from "./heap.ts";
import type { Memory } from "./memory.ts";
import type { NativeAccess, Natives } from "./natives.ts";
import { Thrown, type Reference, type Task } from "./tasks.ts";

const STRING = "Ljava/lang/String;";
const FILE = "Ljava/io/File;";
const DESCRIPTOR = "java/io/FileDescriptor";
const DESCRIPTOR_TYPE = `L${DESCRIPTOR};`;
const ATTRIBUTES = "sun/nio/fs/UnixFileAttributes";
const UNIX_EXCEPTION = "sun/nio/fs/UnixException";
const IO_EXCEPTION = "java/io/IOException";
/** java.io.FileSystemのBA_で始まる定数 */
const [EXISTS, REGULAR, DIRECTORY] = [1, 2, 4];
/** java.io.FileSystemのACCESS_EXECUTEと、accessのX_OK */
const EXECUTE = 1;
/** sun.nio.ch.IOStatus */
const [END_OF_FILE, UNSUPPORTED_CASE] = [-1, -6];
const USER_NAME = "user";
const EACCES = 13;
const SYMLINK_NOFOLLOW = 0x100;
const SUPPORTS_BIRTHTIME = 1 << 16;
const NANOSECONDS = 1_000_000_000n;
/** sun.nio.ch.UnixFileDispatcherImpl.map0のprot */
const MAP_READ_WRITE = 1;

const isExecutable = (node: Node) => node.kind === "directory" || (node.mode & 0o111) !== 0;

export function fileNatives(vm: NativeAccess, memory: Memory): Natives {
  const files: FileSystem = vm.files;
  const nothing = () => {};

  const bytesOfMemory = (address: bigint, length: number): Uint8Array => {
    const { view, offset } = memory.at(Number(address), length);
    return new Uint8Array(view.buffer, view.byteOffset + offset, length);
  };
  const byteArray = (bytes: Uint8Array): JavaObject => {
    const array = vm.newArray("[B", bytes.length);
    bytes.forEach((byte, i) => vm.setElement(array, i, (byte << 24) >> 24));
    return array;
  };
  const encode = (text: string) => byteArray(new TextEncoder().encode(text));
  /** 番地から始まる、0で終わるパス */
  const pathAt = (address: bigint): string => {
    let length = 0;
    while (bytesOfMemory(address + BigInt(length), 1)[0] !== 0) length++;
    return new TextDecoder().decode(bytesOfMemory(address, length));
  };
  const pathOf = (file: JavaObject) => vm.text(vm.getField(file, "java/io/File", "path", STRING) as JavaObject)!;
  const numberOf = (descriptor: JavaObject) => vm.getField(descriptor, DESCRIPTOR, "fd", "I") as number;
  /** FileInputStreamなどが開いているファイルの番号 */
  function* streamOf(stream: JavaObject): Task<number> {
    const descriptor = vm.getField(stream, vm.findField(vm.classNameOf(stream), "fd", DESCRIPTOR_TYPE)!.owner.name, "fd", DESCRIPTOR_TYPE);
    const number = numberOf(descriptor as JavaObject);
    return number === -1 ? yield* vm.throwNew(IO_EXCEPTION, "Stream Closed") : number;
  }

  /** ファイルのエラーを、failに渡す */
  function* attempt<T>(run: () => T | Task<T>, fail: (error: FileError) => Task<never>): Task<T> {
    try {
      const result = run();
      return result !== null && typeof result === "object" && "next" in result ? yield* result : (result as T);
    } catch (error) {
      if (error instanceof FileError) return yield* fail(error);
      throw error;
    }
  }
  const ioError = (error: FileError) => vm.throwNew(IO_EXCEPTION, error.message);
  function* unixError(error: FileError): Task<never> {
    yield* vm.initialize(UNIX_EXCEPTION);
    const exception = vm.allocate(UNIX_EXCEPTION);
    const constructor = vm.selectMethod(UNIX_EXCEPTION, vm.findMethod(UNIX_EXCEPTION, "<init>", "(I)V")!.method, null);
    yield* vm.invokeAny(constructor, ["a", "i"], undefined, [exception, error.errno]);
    throw new Thrown(exception);
  }
  type Run = (...args: any[]) => unknown;
  const wrap = (natives: Record<string, Run>, prefix: string, fail: (error: FileError) => Task<never>): Natives =>
    Object.fromEntries(Object.entries(natives).map(([name, run]) => [prefix + name, (...args: any[]) => attempt(() => run(...args), fail)]));
  /** エラーならfalseを返す */
  const succeeds = (run: () => void): number => {
    try {
      run();
      return 1;
    } catch (error) {
      if (error instanceof FileError) return 0;
      throw error;
    }
  };

  // java.ioのストリーム

  function* open(stream: JavaObject, path: string, flags: number): Task<void> {
    const number = yield* attempt(
      () => {
        const opened = files.open(path, flags);
        if (files.nodeOf(opened).kind !== "directory") return opened;
        files.close(opened);
        throw new FileError("EISDIR");
      },
      (error) => vm.throwNew("java/io/FileNotFoundException", `${path} (${error.message})`),
    );
    const owner = vm.findField(vm.classNameOf(stream), "fd", DESCRIPTOR_TYPE)!.owner.name;
    const descriptor = vm.getField(stream, owner, "fd", DESCRIPTOR_TYPE) as JavaObject;
    vm.setField(descriptor, DESCRIPTOR, "fd", "I", number);
    vm.setField(descriptor, DESCRIPTOR, "append", "Z", flags & OPEN.APPEND ? 1 : 0);
  }
  function* readOne(stream: JavaObject): Task<number> {
    const bytes = files.read(yield* streamOf(stream), 1);
    return bytes.length === 0 ? -1 : bytes[0]!;
  }
  function* checkRange(array: Reference, from: number, count: number): Task<void> {
    if (array === null) yield* vm.throwNew("java/lang/NullPointerException", null);
    if (from < 0 || count < 0 || from + count > vm.arrayLength(array!)) yield* vm.throwNew("java/lang/IndexOutOfBoundsException", null);
  }
  function* readMany(stream: JavaObject, array: Reference, from: number, count: number): Task<number> {
    yield* checkRange(array, from, count);
    if (count === 0) return 0;
    const bytes = files.read(yield* streamOf(stream), count);
    bytes.forEach((byte, i) => vm.setElement(array!, from + i, (byte << 24) >> 24));
    return bytes.length || -1;
  }
  function* writeOne(stream: JavaObject, byte: number): Task<void> {
    files.write(yield* streamOf(stream), Uint8Array.of(byte));
  }
  function* writeMany(stream: JavaObject, array: Reference, from: number, count: number): Task<void> {
    yield* checkRange(array, from, count);
    if (count === 0) return;
    const number = yield* streamOf(stream);
    files.write(number, Uint8Array.from({ length: count }, (_, i) => vm.element(array!, from + i) as number));
  }
  function* ofStream<T>(stream: JavaObject, run: (number: number) => T): Task<T> {
    return run(yield* streamOf(stream));
  }
  const closeDescriptor = (descriptor: JavaObject) => {
    const number = numberOf(descriptor);
    if (number === -1) return;
    vm.setField(descriptor, DESCRIPTOR, "fd", "I", -1);
    files.close(number);
  };

  const streams = {
    "FileInputStream.initIDs()V": nothing,
    "FileInputStream.open0(Ljava/lang/String;)V": (stream: JavaObject, path: JavaObject) => open(stream, vm.text(path)!, 0),
    "FileInputStream.read0()I": readOne,
    "FileInputStream.readBytes([BII)I": readMany,
    "FileInputStream.length0()J": (stream: JavaObject) => ofStream(stream, (number) => BigInt(files.isStandard(number) ? 0 : files.sizeOf(number))),
    "FileInputStream.position0()J": (stream: JavaObject) => ofStream(stream, (number) => BigInt(files.isStandard(number) ? 0 : files.position(number))),
    "FileInputStream.skip0(J)J": (stream: JavaObject, count: bigint) => ofStream(stream, (number) => {
      files.seek(number, files.position(number) + Number(count));
      return count;
    }),
    "FileInputStream.available0()I": (stream: JavaObject) => ofStream(stream, (number) =>
      files.isStandard(number) ? 0 : Math.min(0x7fffffff, Math.max(0, files.sizeOf(number) - files.position(number)))),
    "FileInputStream.isRegularFile0(Ljava/io/FileDescriptor;)Z": (_: unknown, descriptor: JavaObject) =>
      Number(!files.isStandard(numberOf(descriptor)) && files.nodeOf(numberOf(descriptor)).kind === "file"),
    "FileOutputStream.initIDs()V": nothing,
    "FileOutputStream.open0(Ljava/lang/String;Z)V": (stream: JavaObject, path: JavaObject, appends: number) =>
      open(stream, vm.text(path)!, OPEN.WRITE | OPEN.CREATE | (appends ? OPEN.APPEND : OPEN.TRUNCATE)),
    "FileOutputStream.write(IZ)V": writeOne,
    "FileOutputStream.writeBytes([BIIZ)V": writeMany,
    "RandomAccessFile.initIDs()V": nothing,
    // modeの1は読むだけ、2は読み書き。ほかのビットは、保存装置へ書き出す時期を決めるものなので、関係がない
    "RandomAccessFile.open0(Ljava/lang/String;I)V": (stream: JavaObject, path: JavaObject, mode: number) =>
      open(stream, vm.text(path)!, mode & 2 ? OPEN.READ_WRITE | OPEN.CREATE : 0),
    "RandomAccessFile.read0()I": readOne,
    "RandomAccessFile.readBytes0([BII)I": readMany,
    "RandomAccessFile.write0(I)V": writeOne,
    "RandomAccessFile.writeBytes0([BII)V": writeMany,
    "RandomAccessFile.getFilePointer()J": (stream: JavaObject) => ofStream(stream, (number) => BigInt(files.position(number))),
    "RandomAccessFile.seek0(J)V": (stream: JavaObject, offset: bigint) => ofStream(stream, (number) => files.seek(number, Number(offset))),
    "RandomAccessFile.length0()J": (stream: JavaObject) => ofStream(stream, (number) => BigInt(files.sizeOf(number))),
    "RandomAccessFile.setLength0(J)V": (stream: JavaObject, size: bigint) => ofStream(stream, (number) => {
      files.truncate(number, Number(size));
      files.seek(number, Math.min(files.position(number), Number(size)));
    }),
    "FileDescriptor.initIDs()V": nothing,
    "FileDescriptor.getHandle(I)J": () => -1n,
    "FileDescriptor.getAppend(I)Z": () => 0,
    "FileDescriptor.close0()V": closeDescriptor,
    "FileDescriptor.sync0()V": nothing,
    "FileCleanable.cleanupClose0(IJ)V": (number: number) => files.close(number),
  };

  // java.io.File

  const oldFileSystem = {
    "initIDs()V": nothing,
    [`canonicalize0(${STRING})${STRING}`]: (_: unknown, path: JavaObject) => vm.newString(files.canonicalPath(vm.text(path)!)),
    [`getBooleanAttributes0(${FILE})I`]: (_: unknown, file: JavaObject) => {
      const node = files.lookup(pathOf(file));
      return node ? EXISTS | (node.kind === "directory" ? DIRECTORY : node.kind === "file" ? REGULAR : 0) : 0;
    },
    [`checkAccess0(${FILE}I)Z`]: (_: unknown, file: JavaObject, access: number) => {
      const node = files.lookup(pathOf(file));
      return Number(node !== undefined && (!(access & EXECUTE) || isExecutable(node)));
    },
    [`getLastModifiedTime0(${FILE})J`]: (_: unknown, file: JavaObject) => (files.lookup(pathOf(file))?.modified ?? 0n) / 1_000_000n,
    [`getLength0(${FILE})J`]: (_: unknown, file: JavaObject) => {
      const node = files.lookup(pathOf(file));
      return BigInt(node?.kind === "file" ? node.size : 0);
    },
    [`setPermission0(${FILE}IZZ)Z`]: (_: unknown, file: JavaObject, access: number, enable: number, ownerOnly: number) => succeeds(() => {
      const node = files.find(pathOf(file));
      const bits = ownerOnly ? access << 6 : (access << 6) | (access << 3) | access;
      files.setMode(node, enable ? node.mode | bits : node.mode & ~bits);
    }),
    [`setReadOnly0(${FILE})Z`]: (_: unknown, file: JavaObject) => succeeds(() => {
      const node = files.find(pathOf(file));
      files.setMode(node, node.mode & ~0o222);
    }),
    [`setLastModifiedTime0(${FILE}J)Z`]: (_: unknown, file: JavaObject, time: bigint) => succeeds(() => {
      files.find(pathOf(file)).modified = time * 1_000_000n;
    }),
    [`createFileExclusively0(${STRING})Z`]: (_: unknown, path: JavaObject) => {
      // ルートは必ずある
      if (vm.text(path) === "/" || files.lookup(vm.text(path)!)) return 0;
      try {
        files.close(files.open(vm.text(path)!, OPEN.READ_WRITE | OPEN.CREATE | OPEN.EXCLUSIVE));
        return 1;
      } catch (error) {
        // 切れたシンボリックリンクがある
        if (error instanceof FileError && error.errno === new FileError("EEXIST").errno) return 0;
        throw error;
      }
    },
    [`delete0(${FILE})Z`]: (_: unknown, file: JavaObject) => succeeds(() => files.remove(pathOf(file))),
    [`createDirectory0(${FILE})Z`]: (_: unknown, file: JavaObject) => succeeds(() => files.makeDirectory(pathOf(file))),
    [`rename0(${FILE}${FILE})Z`]: (_: unknown, from: JavaObject, to: JavaObject) => succeeds(() => files.rename(pathOf(from), pathOf(to))),
    [`list0(${FILE})[${STRING}`]: function* (_: unknown, file: JavaObject): Task<Reference> {
      if (files.lookup(pathOf(file))?.kind !== "directory") return null;
      const names = files.list(pathOf(file));
      const array = vm.newArray(`[${STRING}`, names.length);
      for (const [i, name] of names.entries()) vm.setElement(array, i, yield* vm.newString(name));
      return array;
    },
    [`getNameMax0(${STRING})J`]: () => 255n,
  };

  // java.nio.file

  const directories = new Map<bigint, string[]>();
  let nextDirectory = 1n;

  const setAttributes = (node: Node, attributes: JavaObject) => {
    const set = (name: string, descriptor: string, value: number | bigint) => vm.setField(attributes, ATTRIBUTES, name, descriptor, value);
    set("st_mode", "I", KIND[node.kind] | node.mode);
    set("st_ino", "J", BigInt(node.id));
    set("st_dev", "J", 1n);
    set("st_rdev", "J", 0n);
    set("st_nlink", "I", node.kind === "directory" ? 2 : node.links);
    set("st_uid", "I", node.owner);
    set("st_gid", "I", node.group);
    set("st_size", "J", BigInt(node.kind === "file" ? node.size : node.kind === "link" ? new TextEncoder().encode(node.target).length : 0));
    for (const [name, time] of [["atime", node.accessed], ["mtime", node.modified], ["ctime", node.changed], ["birthtime", node.created]] as const) {
      const nanoseconds = ((time % NANOSECONDS) + NANOSECONDS) % NANOSECONDS;
      set(`st_${name}_sec`, "J", (time - nanoseconds) / NANOSECONDS);
      set(`st_${name}_nsec`, "J", nanoseconds);
    }
  };
  const setTimes = (node: Node, accessed: bigint, modified: bigint) => Object.assign(node, { accessed, modified });
  const attributesType = `L${ATTRIBUTES};`;
  const dispatcher = {
    "init()I": () => SUPPORTS_BIRTHTIME,
    "getcwd()[B": () => encode(files.realPath(".")),
    "strerror(I)[B": (errno: number) => encode(errorMessage(errno)),
    "open0(JII)I": (path: bigint, flags: number, mode: number) => files.open(pathAt(path), flags, mode),
    "close0(I)V": (number: number) => files.close(number),
    [`stat0(J${attributesType})I`]: (path: bigint, attributes: JavaObject) => {
      try {
        setAttributes(files.find(pathAt(path)), attributes);
        return 0;
      } catch (error) {
        if (error instanceof FileError) return error.errno;
        throw error;
      }
    },
    [`lstat0(J${attributesType})V`]: (path: bigint, attributes: JavaObject) => setAttributes(files.find(pathAt(path), false), attributes),
    [`fstat0(I${attributesType})V`]: (number: number, attributes: JavaObject) => setAttributes(files.nodeOf(number), attributes),
    "access0(JI)I": (path: bigint, mode: number) => {
      try {
        return mode & EXECUTE && !isExecutable(files.find(pathAt(path))) ? EACCES : (files.find(pathAt(path)), 0);
      } catch (error) {
        if (error instanceof FileError) return error.errno;
        throw error;
      }
    },
    "mkdir0(JI)V": (path: bigint, mode: number) => files.makeDirectory(pathAt(path), mode),
    "rmdir0(J)V": (path: bigint) => files.removeDirectory(pathAt(path)),
    "unlink0(J)V": (path: bigint) => files.unlink(pathAt(path)),
    "rename0(JJ)V": (from: bigint, to: bigint) => files.rename(pathAt(from), pathAt(to)),
    "link0(JJ)V": (existing: bigint, path: bigint) => files.link(pathAt(existing), pathAt(path)),
    "symlink0(JJ)V": (target: bigint, path: bigint) => files.makeLink(pathAt(path), pathAt(target)),
    "readlink0(J)[B": (path: bigint) => {
      const node = files.find(pathAt(path), false);
      if (node.kind !== "link") throw new FileError("EINVAL");
      return encode(node.target);
    },
    "realpath0(J)[B": (path: bigint) => encode(files.realPath(pathAt(path))),
    "opendir0(J)J": (path: bigint) => {
      directories.set(nextDirectory, files.list(pathAt(path)));
      return nextDirectory++;
    },
    "readdir0(J)[B": (directory: bigint) => {
      const name = directories.get(directory)!.shift();
      return name === undefined ? null : encode(name);
    },
    "closedir(J)V": (directory: bigint) => void directories.delete(directory),
    "chmod0(JI)V": (path: bigint, mode: number) => files.setMode(files.find(pathAt(path)), mode),
    "fchmod0(II)V": (number: number, mode: number) => files.setMode(files.nodeOf(number), mode),
    "chown0(JII)V": (path: bigint, owner: number, group: number) => files.setOwner(files.find(pathAt(path)), owner, group),
    "lchown0(JII)V": (path: bigint, owner: number, group: number) => files.setOwner(files.find(pathAt(path), false), owner, group),
    "fchown0(III)V": (number: number, owner: number, group: number) => files.setOwner(files.nodeOf(number), owner, group),
    "futimens0(IJJ)V": (number: number, accessed: bigint, modified: bigint) => void setTimes(files.nodeOf(number), accessed, modified),
    "utimensat0(IJJJI)V": (_: number, path: bigint, accessed: bigint, modified: bigint, flags: number) =>
      void setTimes(files.find(pathAt(path), !(flags & SYMLINK_NOFOLLOW)), accessed, modified),
    // 拡張属性は持てない。対応していないファイルシステムと同じエラーにする
    ...Object.fromEntries(
      ["flistxattr(IJI)I", "fgetxattr0(IJJI)I", "fsetxattr0(IJJI)V", "fremovexattr0(IJ)V"].map((name) => [name, () => {
        throw new FileError("ENOTSUP");
      }]),
    ),
    "getpwuid(I)[B": (id: number) => (id === USER_ID ? encode(USER_NAME) : null),
    "getgrgid(I)[B": (id: number) => (id === USER_ID ? encode(USER_NAME) : null),
    "getpwnam0(J)I": (name: bigint) => (pathAt(name) === USER_NAME ? USER_ID : -1),
    "getgrnam0(J)I": (name: bigint) => (pathAt(name) === USER_NAME ? USER_ID : -1),
  };
  const copyAll = (to: number, from: number) => {
    for (let bytes; (bytes = files.read(from, 1 << 20)).length > 0; ) files.write(to, bytes);
  };

  // FileChannel

  /** readvとwritevに渡す、番地と長さの組の並び */
  const vectors = (address: bigint, count: number) => {
    const { view, offset } = memory.at(Number(address), 16 * count);
    return Array.from({ length: count }, (_, i) => ({
      address: view.getBigInt64(offset + 16 * i, true), length: Number(view.getBigInt64(offset + 16 * i + 8, true)),
    }));
  };
  const readTo = (descriptor: JavaObject, address: bigint, length: number, position?: bigint) => {
    const bytes = files.read(numberOf(descriptor), length, position === undefined ? undefined : Number(position));
    bytesOfMemory(address, bytes.length).set(bytes);
    return bytes.length;
  };
  const writeFrom = (descriptor: JavaObject, address: bigint, length: number, position?: bigint) => {
    files.write(numberOf(descriptor), bytesOfMemory(address, length), position === undefined ? undefined : Number(position));
    return length;
  };
  const D = DESCRIPTOR_TYPE;
  const channels = {
    "IOUtil.initIDs()V": nothing,
    "IOUtil.iovMax()I": () => 1024,
    "IOUtil.writevMax()J": () => 0x7fffffffn,
    [`IOUtil.fdVal(${D})I`]: numberOf,
    [`IOUtil.setfdVal(${D}I)V`]: (descriptor: JavaObject, number: number) => vm.setField(descriptor, DESCRIPTOR, "fd", "I", number),
    // ロックの表で、同じファイルを見分ける番号。装置の番号と、ファイルの番号
    [`FileKey.init(${D}[J)V`]: (descriptor: JavaObject, key: JavaObject) => {
      vm.setElement(key, 0, 1n);
      vm.setElement(key, 1, BigInt(files.nodeOf(numberOf(descriptor)).id));
    },
    "NativeThread.init()V": nothing,
    // 0は、ほかのスレッドから読み書きを止められないことを表す
    "NativeThread.current0()J": () => 0n,
    "NativeThread.supportPendingSignals0()Z": () => 0,
    "UnixDispatcher.init()V": nothing,
    "FileDispatcherImpl.init0()V": nothing,
    [`FileDispatcherImpl.transferTo0(${D}JJ${D}Z)J`]: (from: JavaObject, position: bigint, count: bigint, to: JavaObject, appends: number) => {
      if (appends) return BigInt(UNSUPPORTED_CASE);
      const bytes = files.read(numberOf(from), Number(count), Number(position));
      files.write(numberOf(to), bytes);
      return BigInt(bytes.length);
    },
    [`FileDispatcherImpl.transferFrom0(${D}${D}JJZ)J`]: (from: JavaObject, to: JavaObject, position: bigint, count: bigint, appends: number) => {
      if (appends) return BigInt(UNSUPPORTED_CASE);
      const bytes = files.read(numberOf(from), Number(count));
      files.write(numberOf(to), bytes, Number(position));
      return BigInt(bytes.length);
    },
    [`UnixFileDispatcherImpl.read0(${D}JI)I`]: (descriptor: JavaObject, address: bigint, length: number) =>
      readTo(descriptor, address, length) || (length === 0 ? 0 : END_OF_FILE),
    [`UnixFileDispatcherImpl.pread0(${D}JIJ)I`]: (descriptor: JavaObject, address: bigint, length: number, position: bigint) =>
      readTo(descriptor, address, length, position) || (length === 0 ? 0 : END_OF_FILE),
    [`UnixFileDispatcherImpl.readv0(${D}JI)J`]: (descriptor: JavaObject, address: bigint, count: number) => {
      let [total, wanted] = [0, 0];
      for (const vector of vectors(address, count)) {
        total += readTo(descriptor, vector.address, vector.length);
        wanted += vector.length;
      }
      return BigInt(total || (wanted === 0 ? 0 : END_OF_FILE));
    },
    [`UnixFileDispatcherImpl.write0(${D}JI)I`]: (descriptor: JavaObject, address: bigint, length: number) => writeFrom(descriptor, address, length),
    [`UnixFileDispatcherImpl.pwrite0(${D}JIJ)I`]: writeFrom,
    [`UnixFileDispatcherImpl.writev0(${D}JI)J`]: (descriptor: JavaObject, address: bigint, count: number) =>
      BigInt(vectors(address, count).reduce((total, vector) => total + writeFrom(descriptor, vector.address, vector.length), 0)),
    [`UnixFileDispatcherImpl.force0(${D}Z)I`]: () => 0,
    // 負の数なら、今の位置を返すだけ
    [`UnixFileDispatcherImpl.seek0(${D}J)J`]: (descriptor: JavaObject, offset: bigint) => {
      if (offset >= 0n) files.seek(numberOf(descriptor), Number(offset));
      return BigInt(files.position(numberOf(descriptor)));
    },
    [`UnixFileDispatcherImpl.truncate0(${D}J)I`]: (descriptor: JavaObject, size: bigint) => {
      files.truncate(numberOf(descriptor), Number(size));
      return 0;
    },
    [`UnixFileDispatcherImpl.size0(${D})J`]: (descriptor: JavaObject) => BigInt(files.sizeOf(numberOf(descriptor))),
    [`UnixFileDispatcherImpl.available0(${D})I`]: (descriptor: JavaObject) =>
      Math.min(0x7fffffff, Math.max(0, files.sizeOf(numberOf(descriptor)) - files.position(numberOf(descriptor)))),
    [`UnixFileDispatcherImpl.isOther0(${D})Z`]: () => 0,
    // このファイルを使うプロセスは1つなので、いつでもロックできる。JVMの中での重なりは、Javaのコードが調べる
    [`UnixFileDispatcherImpl.lock0(${D}ZJJZ)I`]: () => 0,
    [`UnixFileDispatcherImpl.release0(${D}JJ)V`]: nothing,
    "UnixFileDispatcherImpl.allocationGranularity0()J": () => 4096n,
    [`UnixFileDispatcherImpl.map0(${D}IJJZ)J`]: (descriptor: JavaObject, protection: number, position: bigint, length: bigint) => {
      if (protection === MAP_READ_WRITE) return vm.unimplemented("sun/nio/ch/UnixFileDispatcherImpl", "map0", "書き込めるマッピング");
      const address = memory.allocate(Number(length));
      const target = bytesOfMemory(BigInt(address), Number(length)).fill(0);
      target.set(files.read(numberOf(descriptor), Number(length), Number(position)));
      return BigInt(address);
    },
    "UnixFileDispatcherImpl.unmap0(JJ)I": (address: bigint) => {
      memory.free(Number(address));
      return 0;
    },
  };

  return {
    // 環境変数の型の変換で、このクラスが使われる。プロセスを作るところは「未実装」で落ちる
    "java/lang/ProcessImpl.init()V": nothing,
    // 名前と値を、交互に並べる
    "java/lang/ProcessEnvironment.environ()[[B": () => {
      const texts = Object.entries(vm.environment).flat();
      const array = vm.newArray("[[B", texts.length);
      texts.forEach((text, i) => vm.setElement(array, i, encode(text)));
      return array;
    },
    ...wrap(streams, "java/io/", ioError),
    ...wrap(oldFileSystem, "java/io/UnixFileSystem.", ioError),
    ...wrap(dispatcher, "sun/nio/fs/UnixNativeDispatcher.", unixError),
    ...wrap(
      {
        "LinuxNativeDispatcher.init()V": nothing,
        "LinuxNativeDispatcher.posix_fadvise(IJJI)I": () => 0,
        "LinuxNativeDispatcher.directCopy0(IIJ)I": (to: number, from: number) => {
          copyAll(to, from);
          return 0;
        },
        "UnixFileSystem.bufferedCopy0(IIJIJ)V": copyAll,
      },
      "sun/nio/fs/", unixError,
    ),
    ...wrap(channels, "sun/nio/ch/", ioError),
  };
}
