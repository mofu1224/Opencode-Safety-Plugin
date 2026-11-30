#!/bin/bash
# ホストのOpenCodeから転送されたコマンドを、隔離した作業フォルダで実行する。rootで実行する。
# 使い方: exec.sh <課題名> <base64のコマンド>
set -euo pipefail
[[ "$1" =~ ^[a-z0-9-]+$ ]]
exec bash /opt/sandbox/enter.sh agent bash -c \
  'cd "/home/agent/work/$1" && command="$(printf %s "$2" | base64 -d)" && exec bash -c "$command" </dev/null' _ "$1" "$2"
