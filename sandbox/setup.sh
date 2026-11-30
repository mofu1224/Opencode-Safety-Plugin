#!/bin/bash
# サンドボックス（Debian on WSL）の初期設定。rootで実行する。何度実行してもよい。
set -euo pipefail
version="${1:?OpenCodeの版を指定してください}"

# Windowsのドライブ・コマンドとの連携を切る。反映には wsl --terminate が要る。
cat >/etc/wsl.conf <<'EOF'
[automount]
enabled=false
mountFsTab=false
[interop]
enabled=false
appendWindowsPath=false
[user]
default=agent
EOF

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl git iproute2 nftables nodejs npm python3 python3-venv ripgrep jq zip unzip >/dev/null

id agent >/dev/null 2>&1 || useradd -m -s /bin/bash agent
id broker >/dev/null 2>&1 || useradd -r -m -s /bin/bash broker
passwd -l agent >/dev/null
passwd -l broker >/dev/null
install -d -m 755 /opt/sandbox /opt/sandbox/plugin

if [ "$(/opt/sandbox/cli/bin/opencode --version 2>/dev/null | grep -o '[0-9.]*' | head -1)" != "$version" ]; then
  rm -rf /opt/sandbox/cli /opt/sandbox/npm
  npm install --silent --ignore-scripts --no-audit --no-fund --prefix /opt/sandbox/npm "@opencode/cli-linux-x64@$version"
  install -d /opt/sandbox/cli/bin
  binary="$(find /opt/sandbox/npm/node_modules/@opencode/cli-linux-x64 -type f -size +1M -name 'opencode*' | head -1)"
  install -m 755 "$binary" /opt/sandbox/cli/bin/opencode
fi
/opt/sandbox/cli/bin/opencode --version
