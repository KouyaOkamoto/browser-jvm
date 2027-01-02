// Javaのオブジェクトの外のメモリ。JDKのクラスをまとめたファイルも、ここにあるように見せる。

/**
 * JDKのクラスと資源を1つにまとめたファイル (lib/modules)。
 * 大きいので全部は読み込まず、JavaのコードがUnsafeで読んだ所だけを読む
 */
export interface JdkImage {
  size: number;
  read(offset: number, length: number): Uint8Array;
}

/** nullを有効なアドレスと間違えないように、0は使わない */
const FIRST_ADDRESS = 64;
/** ここから先は、JDKのイメージの中身 */
export const IMAGE_ADDRESS = 0x4000_0000;
/** イメージを一度に読む大きさ */
const CHUNK = 65536;

/** Javaのオブジェクトの外のメモリ */
export class Memory {
  readonly #image: JdkImage | undefined;
  readonly #chunks = new Map<number, Uint8Array>();
  #view = new DataView(new ArrayBuffer(65536));
  #end = FIRST_ADDRESS;
  readonly #sizes = new Map<number, number>();
  /** 返された領域。同じ大きさの確保で使い回す */
  readonly #free = new Map<number, number[]>();

  constructor(image?: JdkImage) {
    this.#image = image;
  }

  allocate(bytes: number): number {
    const size = Math.max(16, (bytes + 15) & ~15);
    let address = this.#free.get(size)?.pop();
    if (address === undefined) {
      address = this.#end;
      this.#end += size;
      if (this.#end > IMAGE_ADDRESS) throw new Error("Javaのオブジェクトの外のメモリが足りない");
      if (this.#end > this.#view.byteLength) {
        const grown = new Uint8Array(Math.max(2 * this.#view.byteLength, this.#end));
        grown.set(new Uint8Array(this.#view.buffer));
        this.#view = new DataView(grown.buffer);
      }
    }
    this.#sizes.set(address, size);
    return address;
  }

  free(address: number): void {
    const size = this.sizeOf(address);
    this.#sizes.delete(address);
    const list = this.#free.get(size);
    if (list) list.push(address);
    else this.#free.set(size, [address]);
  }

  sizeOf(address: number): number {
    const size = this.#sizes.get(address);
    if (size === undefined) throw new Error(`確保していないメモリ${address}`);
    return size;
  }

  /** addressからlengthバイトを読み書きできる場所。JDKのイメージの中なら、読むだけの写しを返す */
  at(address: number, length: number): { view: DataView; offset: number } {
    if (address < IMAGE_ADDRESS) return { view: this.#view, offset: address };
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i++) bytes[i] = this.#imageByte(address - IMAGE_ADDRESS + i);
    return { view: new DataView(bytes.buffer), offset: 0 };
  }

  #imageByte(at: number): number {
    if (!this.#image || at >= this.#image.size) throw new Error(`確保していないメモリ${IMAGE_ADDRESS + at}`);
    const index = Math.floor(at / CHUNK);
    let chunk = this.#chunks.get(index);
    if (!chunk) {
      const start = index * CHUNK;
      chunk = this.#image.read(start, Math.min(CHUNK, this.#image.size - start));
      this.#chunks.set(index, chunk);
    }
    return chunk[at % CHUNK]!;
  }
}
