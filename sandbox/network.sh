#!/bin/bash
# 専用のネットワーク名前空間を作り、通信制限を適用する。rootで実行する。WSLの起動ごとに必要。
set -euo pipefail
nft -f /opt/sandbox/firewall.nft
if ! ip netns list | grep -qw sbx; then
  mkdir -p /etc/netns/sbx
  printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' >/etc/netns/sbx/resolv.conf
  ip netns add sbx
  ip link add sbx0 type veth peer name eth0 netns sbx
  ip addr add 10.200.77.1/30 dev sbx0
  ip link set sbx0 up
  ip -n sbx addr add 10.200.77.2/30 dev eth0
  ip -n sbx link set lo up
  ip -n sbx link set eth0 up
  ip -n sbx route add default via 10.200.77.1
fi
echo 1 >/proc/sys/net/ipv4/ip_forward
