// メモリ上のファイルシステム。Javaのファイルの読み書きは、すべてここで終わる (docs/adr/0007-host-interface.mdの5)。
// 動きはPOSIXに合わせる。利用者はスーパーユーザー1人だけで、許可による制限はない。

/** 中身を必要になるまで読まないファイル */
export interface FileContent {
  readonly size: number;
  read(offset: number, length: number): Uint8Array;
  /** 更新時刻 (ミリ秒)。なければ、JVMを作った時刻になる */
  readonly modified?: number;
  readonly isExecutable?: boolean;
}
/** 一覧を必要になるまで読まないディレクトリ */
export interface DirectoryContent {
  list(): Iterable<readonly [name: string, source: FileSource]>;
  readonly modified?: number;
}
export interface LinkContent {
  readonly target: string;
}
/** 最初から置くファイル */
export type FileSource = Uint8Array | FileContent | DirectoryContent | LinkContent;

/** Linuxのerrnoとstrerrorのメッセージ。Javaの例外のメッセージに出る */
const ERRORS = {
  ENOENT: [2, "No such file or directory"],
  EBADF: [9, "Bad file descriptor"],
  EEXIST: [17, "File exists"],
  ENOTDIR: [20, "Not a directory"],
  EISDIR: [21, "Is a directory"],
  EINVAL: [22, "Invalid argument"],
  ENAMETOOLONG: [36, "File name too long"],
  ENOTEMPTY: [39, "Directory not empty"],
  ELOOP: [40, "Too many levels of symbolic links"],
  ENOTSUP: [95, "Operation not supported"],
  EPERM: [1, "Operation not permitted"],
} as const satisfies Record<string, readonly [number, string]>;

export class FileError extends Error {
  readonly errno: number;
  constructor(name: keyof typeof ERRORS) {
    super(ERRORS[name][1]);
    this.errno = ERRORS[name][0];
  }
}
export const errorMessage = (errno: number): string =>
  Object.values(ERRORS).find(([number]) => number === errno)?.[1] ?? `Unknown error ${errno}`;

/** openのフラグ (Linux)。sun.nio.fs.UnixConstantsと同じ値 */
export const OPEN = {
  WRITE: 0o1, READ_WRITE: 0o2, CREATE: 0o100, EXCLUSIVE: 0o200, TRUNCATE: 0o1000, APPEND: 0o2000, DIRECTORY: 0o200000, NO_FOLLOW: 0o400000,
} as const;
export const KIND = { file: 0o100000, directory: 0o040000, link: 0o120000, device: 0o020000 } as const;
const UMASK = 0o022;
/** ただ1人の利用者の番号 */
export const USER_ID = 0;
const MAX_NAME = 255;
const MAX_LINKS = 40;

interface Times {
  accessed: bigint;
  modified: bigint;
  changed: bigint;
  created: bigint;
}
interface Common extends Times {
  readonly id: number;
  /** 許可のビット */
  mode: number;
  owner: number;
  group: number;
  links: number;
}
export interface FileNode extends Common {
  readonly kind: "file";
  size: number;
  /** 長さはsize以上。まだ読んでいなければsourceから読む */
  data: Uint8Array | undefined;
  source: FileContent | undefined;
}
export interface DirectoryNode extends Common {
  readonly kind: "directory";
  parent: DirectoryNode;
  name: string;
  readonly entries: Map<string, Node>;
  /** まだ読んでいない一覧 */
  pending: DirectoryContent[];
}
export interface LinkNode extends Common {
  readonly kind: "link";
  readonly target: string;
}
/** 乱数など、読むたびに中身を作るもの。書き込みは捨てる */
export interface DeviceNode extends Common {
  readonly kind: "device";
  read(length: number): Uint8Array;
}
export type Node = FileNode | DirectoryNode | LinkNode | DeviceNode;
/** 開けるもの */
export type Openable = Exclude<Node, LinkNode>;

/** 開いているファイル */
interface Open {
  node: Openable;
  offset: number;
  canRead: boolean;
  canWrite: boolean;
  appends: boolean;
}
/** パスが指す場所。ルートや "a/.." では、nameが空になる */
interface Place {
  parent: DirectoryNode;
  name: string;
  node: Node | undefined;
}

export interface FileSystemOptions {
  /** 相対パスの基準。なければ作る */
  workingDirectory: string;
  /** 標準出力 (1) と標準エラー出力 (2) への書き込み */
  write(descriptor: number, bytes: Uint8Array): void;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  // getRandomValuesは、1度に65536バイトまでしか作れない
  for (let at = 0; at < length; at += 65536) crypto.getRandomValues(bytes.subarray(at, at + 65536));
  return bytes;
}

export class FileSystem {
  readonly #options: FileSystemOptions;
  #nodes = 0;
  readonly #root: DirectoryNode;
  readonly #working: DirectoryNode;
  readonly #open = new Map<number, Open>();
  /** 閉じられた標準入出力。書き込みは捨てる */
  readonly #closed = new Set<number>();

  constructor(options: FileSystemOptions) {
    this.#options = options;
    const root: DirectoryNode = { ...this.#common(0o755), kind: "directory", parent: undefined!, name: "", entries: new Map(), pending: [] };
    root.parent = root;
    this.#root = root;
    this.#working = this.#makeDirectories(options.workingDirectory);
    const devices = this.#makeDirectories("dev");
    const addDevice = (name: string, read: DeviceNode["read"]) =>
      this.#attach(devices, name, { ...this.#common(0o666), kind: "device", read });
    addDevice("null", () => new Uint8Array(0));
    for (const name of ["random", "urandom"]) addDevice(name, randomBytes);
  }

  #common(mode: number, modified?: number): Common {
    const now = BigInt(modified === undefined ? Date.now() : Math.floor(modified)) * 1_000_000n;
    return { id: ++this.#nodes, mode, owner: USER_ID, group: USER_ID, links: 1, accessed: now, modified: now, changed: now, created: now };
  }

  // 最初から置くファイル

  /** 途中のディレクトリは作る。すでにあるディレクトリには、ない名前だけを足す */
  mount(path: string, source: FileSource): void {
    const parts = path.split("/").filter((part) => part !== "");
    const name = parts.pop();
    const parent = this.#makeDirectories(parts.join("/"));
    const existing = name === undefined ? parent : this.#entry(parent, name);
    if ("list" in source && existing?.kind === "directory") existing.pending.push(source);
    else if (name === undefined || existing) throw new Error(`${path}には、もうファイルがある`);
    else this.#attach(parent, name, this.#nodeOf(source));
  }

  #makeDirectories(path: string): DirectoryNode {
    let at = this.#root;
    for (const name of path.split("/")) {
      if (name === "") continue;
      let next = this.#entry(at, name);
      if (!next) this.#attach(at, name, (next = this.#newDirectory(0o755)));
      if (next.kind !== "directory") throw new Error(`${path}の途中の${name}は、ディレクトリではない`);
      at = next;
    }
    return at;
  }

  #newDirectory(mode: number, modified?: number): DirectoryNode {
    return { ...this.#common(mode, modified), kind: "directory", parent: this.#root, name: "", entries: new Map(), pending: [] };
  }

  #nodeOf(source: FileSource): Node {
    if (source instanceof Uint8Array) return { ...this.#common(0o644), kind: "file", size: source.length, data: source.slice(), source: undefined };
    if ("target" in source) return { ...this.#common(0o777), kind: "link", target: source.target };
    if ("list" in source) {
      const directory = this.#newDirectory(0o755, source.modified);
      directory.pending.push(source);
      return directory;
    }
    return { ...this.#common(source.isExecutable ? 0o755 : 0o644, source.modified), kind: "file", size: source.size, data: undefined, source };
  }

  #entries(directory: DirectoryNode): Map<string, Node> {
    // ほとんどの呼び出しでは、読み終わっている
    if (directory.pending.length === 0) return directory.entries;
    for (const content of directory.pending.splice(0)) {
      for (const [name, source] of content.list()) {
        const existing = directory.entries.get(name);
        if (!existing) this.#attach(directory, name, this.#nodeOf(source), false);
        else if (existing.kind === "directory" && "list" in source) existing.pending.push(source);
      }
    }
    return directory.entries;
  }
  #entry(directory: DirectoryNode, name: string): Node | undefined {
    return this.#entries(directory).get(name);
  }

  #attach(parent: DirectoryNode, name: string, node: Node, touches = true): void {
    parent.entries.set(name, node);
    if (node.kind === "directory") Object.assign(node, { parent, name });
    if (touches) this.#touch(parent);
  }
  #detach({ parent, name, node }: Place): void {
    parent.entries.delete(name);
    node!.links--;
    this.#touch(parent);
  }
  #touch(node: Node): void {
    node.modified = node.changed = BigInt(Date.now()) * 1_000_000n;
  }

  // パスをたどる

  #walk(path: string, follows: boolean): Place {
    if (path === "") throw new FileError("ENOENT");
    let directory = path.startsWith("/") ? this.#root : this.#working;
    let parts = path.split("/");
    let links = 0;
    while (true) {
      const name = parts.shift();
      if (name === undefined) return { parent: directory.parent, name: "", node: directory };
      if (name === "" || name === ".") continue;
      if (name === "..") {
        directory = directory.parent;
        continue;
      }
      if (new TextEncoder().encode(name).length > MAX_NAME) throw new FileError("ENAMETOOLONG");
      const node = this.#entry(directory, name);
      const isLast = parts.every((part) => part === "");
      const mustBeDirectory = parts.length > 0;
      if (!node) {
        if (!isLast) throw new FileError("ENOENT");
        return { parent: directory, name, node };
      }
      if (node.kind === "link" && (follows || mustBeDirectory)) {
        if (++links > MAX_LINKS) throw new FileError("ELOOP");
        if (node.target.startsWith("/")) directory = this.#root;
        parts = [...node.target.split("/"), ...parts];
        continue;
      }
      if (mustBeDirectory && node.kind !== "directory") throw new FileError("ENOTDIR");
      if (isLast) return { parent: directory, name, node };
      directory = node as DirectoryNode;
    }
  }

  /** 見つからなければENOENT */
  find(path: string, follows = true): Node {
    const { node } = this.#walk(path, follows);
    if (!node) throw new FileError("ENOENT");
    return node;
  }

  /** エラーの代わりにundefinedを返す */
  lookup(path: string): Node | undefined {
    try {
      return this.find(path);
    } catch (error) {
      if (error instanceof FileError) return undefined;
      throw error;
    }
  }

  /** リンクと "." と ".." のない絶対パス */
  realPath(path: string): string {
    const { parent, name, node } = this.#walk(path, true);
    if (!node) throw new FileError("ENOENT");
    if (node.kind === "directory") return this.#pathOf(node);
    return `${parent === this.#root ? "" : this.#pathOf(parent)}/${name}`;
  }
  #pathOf(directory: DirectoryNode): string {
    const names: string[] = [];
    for (let at = directory; at !== this.#root; at = at.parent) names.unshift(at.name);
    return `/${names.join("/")}`;
  }

  /** ある所まではrealPathと同じ。その先は、文字だけで "." と ".." を取り除く */
  canonicalPath(path: string): string {
    const parts = path.split("/");
    for (let count = parts.length; count > 0; count--) {
      const prefix = parts.slice(0, count).join("/") || "/";
      if (!this.lookup(prefix)) continue;
      const names = this.realPath(prefix).split("/").filter((name) => name !== "");
      for (const part of parts.slice(count)) {
        if (part === "..") names.pop();
        else if (part !== "" && part !== ".") names.push(part);
      }
      return `/${names.join("/")}`;
    }
    throw new FileError("ENOENT");
  }

  // ディレクトリとファイルの名前

  #newPlace(path: string): Place {
    const place = this.#walk(path, false);
    if (place.node) throw new FileError("EEXIST");
    return place;
  }
  makeDirectory(path: string, mode = 0o777): void {
    const { parent, name } = this.#newPlace(path);
    this.#attach(parent, name, this.#newDirectory(mode & ~UMASK));
  }
  makeLink(path: string, target: string): void {
    if (target === "") throw new FileError("ENOENT");
    const { parent, name } = this.#newPlace(path);
    this.#attach(parent, name, this.#nodeOf({ target }));
  }
  /** 同じファイルに、別の名前を付ける */
  link(existing: string, path: string): void {
    const node = this.find(existing, false);
    if (node.kind === "directory") throw new FileError("EPERM");
    const { parent, name } = this.#newPlace(path);
    node.links++;
    this.#attach(parent, name, node);
  }
  list(path: string): string[] {
    const node = this.find(path);
    if (node.kind !== "directory") throw new FileError("ENOTDIR");
    return [...this.#entries(node).keys()];
  }
  unlink(path: string): void {
    const place = this.#walk(path, false);
    if (!place.node) throw new FileError("ENOENT");
    if (place.node.kind === "directory") throw new FileError("EISDIR");
    this.#detach(place);
  }
  removeDirectory(path: string): void {
    const place = this.#walk(path, false);
    if (!place.node) throw new FileError("ENOENT");
    if (place.node.kind !== "directory") throw new FileError("ENOTDIR");
    if (place.name === "") throw new FileError("EINVAL");
    if (this.#entries(place.node).size > 0) throw new FileError("ENOTEMPTY");
    this.#detach(place);
  }
  remove(path: string): void {
    if (this.find(path, false).kind === "directory") this.removeDirectory(path);
    else this.unlink(path);
  }
  rename(from: string, to: string): void {
    const source = this.#walk(from, false);
    const target = this.#walk(to, false);
    const { node } = source;
    if (!node) throw new FileError("ENOENT");
    if (source.name === "" || target.name === "") throw new FileError("EINVAL");
    if (node === target.node) return;
    if (node.kind === "directory") {
      for (let at = target.parent; at !== this.#root; at = at.parent) if (at === node) throw new FileError("EINVAL");
    }
    if (target.node) {
      if (node.kind === "directory" && target.node.kind !== "directory") throw new FileError("ENOTDIR");
      if (node.kind !== "directory" && target.node.kind === "directory") throw new FileError("EISDIR");
      if (target.node.kind === "directory" && this.#entries(target.node).size > 0) throw new FileError("ENOTEMPTY");
      this.#detach(target);
    }
    source.parent.entries.delete(source.name);
    this.#touch(source.parent);
    this.#attach(target.parent, target.name, node);
  }

  // 中身の読み書き

  /** ファイル全体。写しではないので、書き換えてはいけない */
  contentOf(node: FileNode): Uint8Array {
    return this.#load(node).subarray(0, node.size);
  }
  #load(node: FileNode): Uint8Array {
    if (!node.data) {
      node.data = node.source!.read(0, node.size);
      node.source = undefined;
    }
    return node.data;
  }
  #readAt(node: FileNode, offset: number, length: number): Uint8Array {
    const count = Math.max(0, Math.min(length, node.size - offset));
    if (count === 0) return new Uint8Array(0);
    return node.data ? node.data.subarray(offset, offset + count) : node.source!.read(offset, count);
  }
  #resize(node: FileNode, size: number): void {
    let data = this.#load(node);
    if (size > data.length) {
      const grown = new Uint8Array(Math.max(size, 2 * data.length, 64));
      grown.set(data.subarray(0, node.size));
      node.data = data = grown;
    } else if (size < node.size) data.fill(0, size, node.size);
    node.size = size;
    this.#touch(node);
  }

  open(path: string, flags: number, mode = 0o666): number {
    const creates = (flags & OPEN.CREATE) !== 0;
    const exclusive = creates && (flags & OPEN.EXCLUSIVE) !== 0;
    const writes = (flags & (OPEN.WRITE | OPEN.READ_WRITE)) !== 0;
    const place = this.#walk(path, !exclusive && !(flags & OPEN.NO_FOLLOW));
    let { node } = place;
    if (node && exclusive) throw new FileError("EEXIST");
    if (!node) {
      if (!creates) throw new FileError("ENOENT");
      // 作るファイルの名前の後に "/" は付けられない
      if (path.endsWith("/")) throw new FileError("EISDIR");
      node = { ...this.#common(mode & ~UMASK), kind: "file", size: 0, data: new Uint8Array(0), source: undefined };
      this.#attach(place.parent, place.name, node);
    }
    if (node.kind === "link") throw new FileError("ELOOP");
    if (node.kind === "directory" && (writes || creates)) throw new FileError("EISDIR");
    if (node.kind !== "directory" && flags & OPEN.DIRECTORY) throw new FileError("ENOTDIR");
    if (node.kind === "file" && writes && flags & OPEN.TRUNCATE) this.#resize(node, 0);
    let descriptor = 3;
    while (this.#open.has(descriptor)) descriptor++;
    this.#open.set(descriptor, {
      node, offset: 0, canRead: !(flags & OPEN.WRITE), canWrite: writes, appends: (flags & OPEN.APPEND) !== 0,
    });
    return descriptor;
  }

  close(descriptor: number): void {
    if (descriptor >= 0 && descriptor <= 2) this.#closed.add(descriptor);
    else if (!this.#open.delete(descriptor)) throw new FileError("EBADF");
  }

  #opened(descriptor: number): Open {
    const open = this.#open.get(descriptor);
    if (!open) throw new FileError("EBADF");
    return open;
  }
  #openedFile(descriptor: number): Open & { node: FileNode | DeviceNode } {
    const open = this.#opened(descriptor);
    if (open.node.kind === "directory") throw new FileError("EISDIR");
    return open as Open & { node: FileNode | DeviceNode };
  }
  nodeOf(descriptor: number): Openable {
    return this.#opened(descriptor).node;
  }
  isStandard(descriptor: number): boolean {
    return descriptor >= 0 && descriptor <= 2;
  }

  /** positionを渡せば、そこから読み、今の位置を変えない。終わりなら長さ0。写しではないので、すぐに使うこと */
  read(descriptor: number, length: number, position?: number): Uint8Array {
    // 標準入力は、最初から終わりに達している
    if (descriptor === 0) return new Uint8Array(0);
    const open = this.#openedFile(descriptor);
    if (!open.canRead) throw new FileError("EBADF");
    if (open.node.kind === "device") return open.node.read(length);
    const bytes = this.#readAt(open.node, position ?? open.offset, length);
    if (position === undefined) open.offset += bytes.length;
    return bytes;
  }
  write(descriptor: number, bytes: Uint8Array, position?: number): void {
    if (descriptor === 1 || descriptor === 2) {
      if (!this.#closed.has(descriptor)) this.#options.write(descriptor, bytes);
      return;
    }
    const open = this.#openedFile(descriptor);
    if (!open.canWrite) throw new FileError("EBADF");
    if (bytes.length === 0 || open.node.kind === "device") return;
    const at = open.appends ? open.node.size : (position ?? open.offset);
    if (at + bytes.length > open.node.size) this.#resize(open.node, at + bytes.length);
    else this.#touch(open.node);
    this.#load(open.node).set(bytes, at);
    if (position === undefined) open.offset = at + bytes.length;
  }
  position(descriptor: number): number {
    return this.#opened(descriptor).offset;
  }
  seek(descriptor: number, offset: number): void {
    if (offset < 0) throw new FileError("EINVAL");
    this.#opened(descriptor).offset = offset;
  }
  sizeOf(descriptor: number): number {
    const { node } = this.#opened(descriptor);
    return node.kind === "file" ? node.size : 0;
  }
  truncate(descriptor: number, size: number): void {
    const open = this.#openedFile(descriptor);
    if (!open.canWrite || size < 0 || open.node.kind === "device") throw new FileError("EINVAL");
    this.#resize(open.node, size);
  }
  /** -1なら変えない */
  setOwner(node: Node, owner: number, group: number): void {
    if (owner !== -1) node.owner = owner;
    if (group !== -1) node.group = group;
    node.changed = BigInt(Date.now()) * 1_000_000n;
  }
  setMode(node: Node, mode: number): void {
    node.mode = mode & 0o7777;
    node.changed = BigInt(Date.now()) * 1_000_000n;
  }
}
