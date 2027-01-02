import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const pinned = (name: string): string => {
  const value = new RegExp(`^${name}=(.+)$`, "m").exec(read("scripts/versions.env"))?.[1];
  assert.ok(value, `${name} が versions.env にない`);
  return value;
};

test("Nodeが固定した版で動いている", () => {
  assert.equal(process.versions.node, pinned("NODE_VERSION"));
  assert.equal(JSON.parse(read("package.json")).engines.node, pinned("NODE_VERSION"));
});

test("JDKが固定した版である", () => {
  const release = read(".toolchain/jdk/release");
  assert.match(release, /^IMPLEMENTOR="Eclipse Adoptium"$/m);
  const java = new URL(".toolchain/jdk/bin/java", root).pathname;
  const version = execFileSync(java, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.ok(version.includes(`(build ${pinned("JDK_VERSION")}-LTS)`), version);
});

test("npmの依存がすべて完全一致の版で固定されている", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies, undefined);
  for (const [name, version] of Object.entries<string>(pkg.devDependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, name);
    assert.equal(JSON.parse(read(`node_modules/${name}/package.json`)).version, version, name);
  }
});

test("WasmGCとJSPIがフラグなしで使える", () => {
  const jspi = WebAssembly as unknown as Record<string, unknown>;
  assert.equal(typeof jspi.promising, "function");
  assert.equal(typeof jspi.Suspending, "function");
  // (type (struct (field (mut i64)))) だけのモジュール
  const bytes = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 5, 1, 0x5f, 1, 0x7e, 1);
  assert.equal(WebAssembly.validate(bytes), true);
});
