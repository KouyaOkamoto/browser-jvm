// ブロックのつながりを、Wasmのblock、loop、ifの入れ子に組み立てる。

import { op } from "../wasm/encoder.ts";
import type { Block } from "./instructions.ts";

/** ブロックの中身を出す側。どのブロックも、直前に進むブロックの少なくとも1つより後に呼ばれる */
export interface BlockEmitter {
  out: number[];
  /**
   * ブロックの最後の分岐以外を出す。
   * 行き先が2つなら、0番へ進む条件をi32でスタックに残す。3つ以上なら、行き先の番号を残す
   *
   * jumpは、途中から例外のハンドラのブロックへ進む命令を作る。nestingは、emitの中で開いている入れ子の数
   */
  emit(block: number, jump: (handler: number, nesting: number) => number[]): void;
  /** 命令を出すのに使うi32のローカル変数を確保する */
  newLocal(): number;
}

const append = (out: number[], bytes: readonly number[]) => {
  for (const byte of bytes) out.push(byte);
};

/** 例外のハンドラも含めた、次に進むブロック */
const edgesOf = (block: Block) => [...block.successors, ...block.handlers.map((handler) => handler.block)];

/** 入口からの深さ優先探索の、帰りがけの逆順 */
function reversePostorder(blocks: readonly Block[]): number[] {
  const order: number[] = [];
  const seen = new Set([0]);
  // 深いメソッドでも呼び出しのスタックを使い切らないように、自分で積む
  const edges = blocks.map(edgesOf);
  const stack: { block: number; next: number }[] = [{ block: 0, next: 0 }];
  while (stack.length > 0) {
    const top = stack.at(-1)!;
    const successor = edges[top.block]![top.next++];
    if (successor === undefined) {
      order.push(top.block);
      stack.pop();
    } else if (!seen.has(successor)) {
      seen.add(successor);
      stack.push({ block: successor, next: 0 });
    }
  }
  return order.reverse();
}

/** 各ブロックの直近の支配ブロックを、orderでの位置で返す (Cooper, Harvey, Kennedyの方法) */
function dominators(order: readonly number[], predecessors: readonly number[][]): number[] {
  const idom = new Array<number>(order.length).fill(-1);
  idom[0] = 0;
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 1; i < order.length; i++) {
      let dominator = -1;
      for (const p of predecessors[i]!) {
        if (idom[p] === -1) continue;
        if (dominator === -1) dominator = p;
        else {
          let other = p;
          while (other !== dominator) {
            while (other > dominator) other = idom[other]!;
            while (dominator > other) dominator = idom[dominator]!;
          }
        }
      }
      if (idom[i] !== dominator) {
        idom[i] = dominator;
        changed = true;
      }
    }
  }
  return idom;
}

/**
 * 制御フロー全体を出す。入口が複数あるループがあるときは、分岐先の番号で振り分ける形にする。
 * 出した命令の後ろには決して進まない
 */
export function emitControlFlow(blocks: readonly Block[], emitter: BlockEmitter, alwaysDispatch = false): void {
  const order = reversePostorder(blocks);
  const position = new Array<number>(blocks.length);
  order.forEach((block, i) => (position[block] = i));
  // ここから先のブロックの番号は、すべてorderでの位置
  const successors = order.map((block) => blocks[block]!.successors.map((s) => position[s]!));
  const edges = order.map((block) => edgesOf(blocks[block]!).map((s) => position[s]!));
  const isHandler = order.map(() => false);
  for (const block of blocks) for (const handler of block.handlers) isHandler[position[handler.block]!] = true;
  const predecessors: number[][] = order.map(() => []);
  edges.forEach((list, i) => list.forEach((s) => predecessors[s]!.push(i)));
  const idom = dominators(order, predecessors);
  const dominates = (a: number, b: number): boolean => {
    while (b > a) b = idom[b]!;
    return a === b;
  };
  const reducible = edges.every((list, i) => list.every((s) => s > i || dominates(s, i)));
  if (reducible && !alwaysDispatch) emitNested(order, position, successors, predecessors, isHandler, idom, emitter);
  else emitDispatch(order, position, successors, emitter);
  append(emitter.out, op.unreachable);
}

/**
 * 支配木に沿って入れ子にする。
 * Norman Ramsey, "Beyond Relooper" (ICFP 2022) の方法
 */
function emitNested(
  order: readonly number[],
  position: readonly number[],
  successors: readonly number[][],
  predecessors: readonly number[][],
  isHandler: readonly boolean[],
  idom: readonly number[],
  { out, emit }: BlockEmitter,
): void {
  const children: number[][] = order.map(() => []);
  for (let i = 1; i < order.length; i++) children[idom[i]!]!.push(i);
  const isLoopHeader = predecessors.map((list, i) => list.some((p) => p >= i));
  // 分岐で飛んでくるブロック。それ以外は、直前のブロックの中に直接置ける
  const needsLabel = predecessors.map(
    (list, i) => isHandler[i] || list.filter((p) => p < i).length > 1 || list.some((p) => successors[p]!.length > 2),
  );
  // 内側から見たラベルの並び。末尾が一番内側
  const labels: { kind: "loop" | "after" | "if"; block: number }[] = [];
  const depth = (kind: "loop" | "after", block: number): number => {
    const index = labels.findLastIndex((label) => label.kind === kind && label.block === block);
    if (index < 0) throw new Error("分岐先のラベルがない");
    return labels.length - 1 - index;
  };
  const labelOf = (from: number, to: number) => (to <= from ? depth("loop", to) : depth("after", to));

  // 大きなメソッドでも呼び出しのスタックを使い切らないように、後でする仕事を自分で積む
  const tasks: (() => void)[] = [];
  const later = (...steps: (() => void)[]) => void tasks.push(...steps.reverse());
  const close = () => {
    labels.pop();
    append(out, op.end);
  };

  const branch = (from: number, to: number) => {
    if (to <= from || needsLabel[to]) append(out, op.br(labelOf(from, to)));
    else tree(to);
  };
  const tree = (block: number) => {
    if (isLoopHeader[block]) {
      append(out, op.loopStart);
      labels.push({ kind: "loop", block });
      later(close);
    }
    const followers = children[block]!.filter((child) => needsLabel[child]);
    // 位置が後のブロックほど外側に置く。先のブロックから後のブロックへ進めるようにするため
    for (const follower of followers.toReversed()) {
      append(out, op.blockStart);
      labels.push({ kind: "after", block: follower });
      later(close, () => tree(follower));
    }
    emit(order[block]!, (handler, nesting) => op.br(labelOf(block, position[handler]!) + nesting));
    const next = successors[block]!;
    if (next.length === 1) later(() => branch(block, next[0]!));
    else if (next.length === 2) {
      append(out, op.ifStart());
      labels.push({ kind: "if", block });
      later(
        () => branch(block, next[0]!),
        () => {
          append(out, op.else);
          branch(block, next[1]!);
        },
        close,
      );
    } else if (next.length > 2) {
      append(out, op.brTable(next.map((to) => labelOf(block, to)), labelOf(block, next[0]!)));
    }
  };
  tree(0);
  for (let task; (task = tasks.pop()); ) task();
}

/** 次のブロックの番号を変数に入れ、ループの先頭のbr_tableで振り分ける */
function emitDispatch(
  order: readonly number[],
  position: readonly number[],
  successors: readonly number[][],
  { out, emit, newLocal }: BlockEmitter,
): void {
  const next = newLocal();
  const choice = newLocal();
  const jump = (to: number, loopDepth: number) => [...op.i32Const(to), ...op.localSet(next), ...op.br(loopDepth)];
  const go = (to: number, loopDepth: number) => append(out, jump(to, loopDepth));
  append(out, op.loopStart);
  for (const _ of order) append(out, op.blockStart);
  append(out, op.localGet(next));
  append(out, op.brTable(order.map((_, i) => i), 0));
  order.forEach((block, i) => {
    append(out, op.end);
    const loopDepth = order.length - 1 - i;
    emit(block, (handler, nesting) => jump(position[handler]!, loopDepth + nesting));
    const list = successors[i]!;
    if (list.length === 1) go(list[0]!, loopDepth);
    else if (list.length === 2) {
      append(out, op.ifStart());
      go(list[0]!, loopDepth + 1);
      append(out, op.else);
      go(list[1]!, loopDepth + 1);
      append(out, op.end);
    } else if (list.length > 2) {
      // 行き先ごとに小さなブロックを作り、番号を変数に入れてからループの先頭へ戻る
      append(out, op.localSet(choice));
      for (const _ of list) append(out, op.blockStart);
      append(out, op.localGet(choice));
      append(out, op.brTable(list.map((_, k) => k), 0));
      list.forEach((to, k) => {
        append(out, op.end);
        go(to, loopDepth + list.length - 1 - k);
      });
    }
  });
  append(out, op.end);
}
