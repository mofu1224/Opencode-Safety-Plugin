#!/bin/bash
# 隔離したネットワークで、権限を落として標準入力のスクリプトを実行する。rootで実行する。
# 使い方: enter.sh <agent|broker> <コマンド…>
set -euo pipefail
user="$1"
shift
exec ip netns exec sbx setpriv --reuid "$user" --regid "$user" --init-groups --no-new-privs \
  --inh-caps=-all --bounding-set=-all --reset-env -- "$@"
