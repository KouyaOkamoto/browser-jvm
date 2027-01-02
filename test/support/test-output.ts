// テスト用のクラスTestOutputのnativeメソッド。本物のJavaで使う実装はtest/support/java/にある。
import type { JvmOptions } from "../../src/jvm/jvm.ts";

const view = new DataView(new ArrayBuffer(8));

export default function create(write: (text: string) => void): JvmOptions["natives"] {
  return (vm) => ({
    "TestOutput.print(I)V": (value: number) => write(`int ${value}\n`),
    "TestOutput.print(J)V": (value: bigint) => write(`long ${value}\n`),
    "TestOutput.print(F)V": (value: number) => {
      view.setFloat32(0, value);
      write(`float ${Number.isNaN(value) ? "7fc00000" : view.getUint32(0).toString(16)}\n`);
    },
    "TestOutput.print(D)V": (value: number) => {
      view.setFloat64(0, value);
      write(`double ${Number.isNaN(value) ? "7ff8000000000000" : view.getBigUint64(0).toString(16)}\n`);
    },
    "TestOutput.print(Ljava/lang/String;)V": (value) => {
      const text = vm.text(value)?.replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
      write(`string ${text ?? null}\n`);
    },
  });
}
