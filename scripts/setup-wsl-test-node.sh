#!/usr/bin/env bash
# Install the portable Linux Node used by the WSL-isolated test runner.
# Run from PowerShell: wsl -d Ubuntu -- bash /mnt/d/AI/oah/scripts/setup-wsl-test-node.sh
set -euo pipefail

version="${1:-24.14.0}"
install_root="$HOME/.local/share/oah"
install_dir="$install_root/node-v${version}-linux-x64"

if [ -x "$install_dir/bin/node" ]; then
  echo "Portable Linux Node already installed: $("$install_dir/bin/node" --version)"
  exit 0
fi
if [ "$(uname -m)" != "x86_64" ]; then
  echo "This setup script currently supports x86_64 WSL only (found $(uname -m))." >&2
  exit 1
fi

mkdir -p "$install_root"
tmp="$(mktemp -d /tmp/oah-node-install-XXXXXX)"
trap 'rm -rf -- "$tmp"' EXIT
url="https://nodejs.org/dist/v${version}/node-v${version}-linux-x64.tar.xz"
echo "Downloading $url ..."
curl -L -fsS --retry 2 --max-time 900 "$url" -o "$tmp/node.tar.xz"
tar -xJf "$tmp/node.tar.xz" -C "$install_root"
"$install_dir/bin/node" --version
