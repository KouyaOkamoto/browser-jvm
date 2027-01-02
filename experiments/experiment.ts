// 実験の本体とそれを動かす側の約束。実験の本体はNodeとChromeのWorkerで同じものが動く。

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface Result {
  checks: Check[];
  /** 合否のない計測値と観察 */
  measurements: Record<string, unknown>;
}

export interface Host {
  /** GCをしてから、このプロセスの使用メモリ (RSS、バイト) を返す */
  memory(): Promise<number>;
  /** 強制的にGCする */
  gc(): void;
}

export type Experiment = (params: any, host: Host) => Promise<Result>;

/** 例外も「不合格」として記録し、残りの確認を続ける */
export function checker() {
  const checks: Check[] = [];
  const check = async (name: string, body: () => unknown): Promise<void> => {
    try {
      const value = await body();
      checks.push(value === true ? { name, pass: true } : { name, pass: false, detail: String(value) });
    } catch (error) {
      checks.push({ name, pass: false, detail: String(error) });
    }
  };
  return { checks, check };
}

export async function load(name: string): Promise<Experiment> {
  return (await import(`./${name}/experiment.ts`)).default;
}
