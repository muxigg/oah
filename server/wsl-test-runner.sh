#!/usr/bin/env bash
# Woodland controlled test runner, isolated copy inside WSL.
# Usage:
#   wsl-test-runner.sh --check [node_dir]
#   wsl-test-runner.sh <linux-worktree-path> [node_dir] [install_mode] [test_command]
set -u
set -o pipefail

default_node_dir="$HOME/.local/share/oah/node-v24.14.0-linux-x64"

if [ "${1:-}" = "--check" ]; then
  node_dir="${2:-}"
  [ -n "$node_dir" ] || node_dir="$default_node_dir"
  if [ ! -x "$node_dir/bin/node" ]; then
    echo "oah-wsl: Linux Node not found at $node_dir/bin/node" >&2
    exit 87
  fi
  "$node_dir/bin/node" --version
  exit $?
fi

if [ "${1:-}" = "--check-pnpm" ]; then
  node_dir="${2:-}"
  [ -n "$node_dir" ] || node_dir="$default_node_dir"
  if [ ! -x "$node_dir/bin/pnpm" ]; then
    echo "oah-wsl: pnpm not found in $node_dir/bin" >&2
    exit 87
  fi
  export PATH="$node_dir/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  "$node_dir/bin/pnpm" --version
  exit $?
fi

src="${1:-}"
node_dir="${2:-}"
[ -n "$node_dir" ] || node_dir="$default_node_dir"
install_mode="${3:-auto}"
test_command="${4:-npm test}"

if [ ! -x "$node_dir/bin/node" ]; then
  echo "oah-wsl: Linux Node not found at $node_dir/bin/node" >&2
  exit 87
fi
if [ ! -d "$src" ]; then
  echo "oah-wsl: source worktree not found: $src" >&2
  exit 88
fi
tmp="$(mktemp -d /tmp/oah-test-XXXXXX)" || exit 89
cleanup() {
  status=$?
  trap - EXIT
  rm -rf -- "$tmp" 2>/dev/null || true
  exit "$status"
}
trap cleanup EXIT

# Work on a fresh copy. Tests must not modify the real task worktree or read
# Windows-built node_modules. The real Windows worktree is still readable via
# /mnt, so this is a disposable test workspace, not a hard security boundary.
if ! tar -C "$src" --exclude='./.git' --exclude='./node_modules' -cf - . | tar -C "$tmp" -xf -; then
  echo "oah-wsl: failed to copy the worktree into the temporary directory" >&2
  exit 90
fi
mkdir -p "$tmp/.home" || exit 91
export HOME="$tmp/.home"
# Do not inherit /mnt/... Windows executable paths from WSL interop: a Windows
# pnpm shim must never be mistaken for the Linux package manager here.
export PATH="$node_dir/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export CI=1
export OAH_TEST_ISOLATED=1
export npm_config_update_notifier=false

cd "$tmp" || exit 91
echo "oah-wsl: testing a temporary copy at $tmp (the real worktree is untouched)" >&2

install_command=""
case "$install_mode" in
  auto)
    if [ -f pnpm-lock.yaml ]; then
      if ! command -v pnpm >/dev/null 2>&1; then
        echo "oah-wsl: pnpm-lock.yaml found but pnpm is unavailable in WSL; install pnpm or pick another dependency mode" >&2
        exit 92
      fi
      install_command="pnpm install --frozen-lockfile"
    elif [ -f package-lock.json ]; then
      install_command="npm ci --no-audit --no-fund"
    fi
    ;;
  none)
    ;;
  npm-ci)
    if [ ! -f package-lock.json ]; then
      echo "oah-wsl: dependency mode npm-ci requires package-lock.json in the task worktree" >&2
      exit 92
    fi
    install_command="npm ci --no-audit --no-fund"
    ;;
  npm-install)
    install_command="npm install --no-audit --no-fund"
    ;;
  pnpm-frozen)
    if [ ! -f pnpm-lock.yaml ]; then
      echo "oah-wsl: dependency mode pnpm-frozen requires pnpm-lock.yaml in the task worktree" >&2
      exit 92
    fi
    if ! command -v pnpm >/dev/null 2>&1; then
      echo "oah-wsl: pnpm is unavailable in WSL" >&2
      exit 92
    fi
    install_command="pnpm install --frozen-lockfile"
    ;;
  pnpm-install)
    if ! command -v pnpm >/dev/null 2>&1; then
      echo "oah-wsl: pnpm is unavailable in WSL" >&2
      exit 92
    fi
    install_command="pnpm install"
    ;;
  *)
    echo "oah-wsl: unknown dependency mode: $install_mode" >&2
    exit 92
    ;;
esac

if [ -n "$install_command" ]; then
  echo "oah-wsl: install-command=$install_command" >&2
  echo "oah-wsl: installing dependencies in the temporary copy" >&2
  timeout --kill-after=5s 120s bash -c "$install_command"
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "oah-wsl: dependency installation failed (exit $status)" >&2
    exit "$status"
  fi
else
  echo "oah-wsl: dependency installation skipped (mode=$install_mode)" >&2
fi

echo "oah-wsl: test-command=$test_command" >&2
timeout --kill-after=5s 210s bash -c "$test_command"
status=$?
if [ "$status" -eq 124 ]; then
  echo "oah-wsl: test command timed out inside WSL" >&2
fi
exit "$status"
