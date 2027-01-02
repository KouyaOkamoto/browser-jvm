#!/usr/bin/env bash
# 固定した版のJDKとNodeを .toolchain/ に置き、npmの依存を入れる (Linux x64専用)。
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/versions.env

if [ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]; then
  echo "setup.sh: Linux x64以外には対応していません: $(uname -s)-$(uname -m)" >&2
  exit 1
fi

fetch() { # 名前 URL SHA256
  local dir=".toolchain/$1" tmp
  if [ -f "$dir/.sha256" ] && [ "$(cat "$dir/.sha256")" = "$3" ]; then
    echo "$1: 導入済み"
    return
  fi
  tmp=$(mktemp -d .toolchain/tmp.XXXXXX)
  curl -fsSL --retry 4 -o "$tmp/archive" "$2"
  echo "$3  $tmp/archive" | sha256sum -c --quiet -
  mkdir "$tmp/out"
  tar -xf "$tmp/archive" -C "$tmp/out" --strip-components=1
  echo "$3" > "$tmp/out/.sha256"
  rm -rf "$dir"
  mv "$tmp/out" "$dir"
  rm -rf "$tmp"
  echo "$1: 導入しました"
}

mkdir -p .toolchain
fetch jdk "$JDK_URL" "$JDK_SHA256"
fetch node "$NODE_URL" "$NODE_SHA256"

source scripts/env.sh
npm ci --no-audit --no-fund
