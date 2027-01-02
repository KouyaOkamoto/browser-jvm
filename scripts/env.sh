# 使い方: source scripts/env.sh  (固定した版のJDKとNodeをPATHの先頭に置く)
_bjvm_root="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
export JAVA_HOME="$_bjvm_root/.toolchain/jdk"
export PATH="$JAVA_HOME/bin:$_bjvm_root/.toolchain/node/bin:$PATH"
unset _bjvm_root
