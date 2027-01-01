# browser-jvm

ブラウザ内で動くJava 25専用のJVMです。現在はフェーズ0（土台と実現性の確認）で、Javaのプログラムはまだ動きません。

- [実行計画](docs/PLAN.md)
- [現在の状況](docs/STATUS.md)

## 準備

Linux x64で、固定した版のJDK 25とNodeを `.toolchain/` に導入します。

```
scripts/setup.sh
source scripts/env.sh
npm test
```
