#!/usr/bin/env bash
# Install the portable Linux Node used by the WSL-isolated test runner.
# Run from PowerShell: wsl -d Ubuntu -- bash /mnt/d/AI/oah/scripts/setup-wsl-test-node.sh
set -euo pipefail

version="${1:-24.14.0}"
install_root="$HOME/.local/share/oah"
install_dir="$install_root/node-v${version}-linux-x64"

install_pnpm() {
  if [ -x "$install_dir/bin/pnpm" ]; then
    echo "Portable pnpm already installed: $("$install_dir/bin/pnpm" --version)"
    return
  fi
  echo "Installing pnpm for the portable Linux Node ..."
  env PATH="$install_dir/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    "$install_dir/bin/npm" install -g pnpm@11.24.0 --no-audit --no-fund
}

if [ -x "$install_dir/bin/node" ]; then
  echo "Portable Linux Node already installed: $("$install_dir/bin/node" --version)"
  install_pnpm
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
install_pnpm
