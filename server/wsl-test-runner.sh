#!/usr/bin/env bash
# Woodland Crew controlled test runner, isolated copy inside WSL.
# Usage:
#   wsl-test-runner.sh --check [node_dir]
#   wsl-test-runner.sh <linux-worktree-path> [node_dir]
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

src="${1:-}"
node_dir="${2:-}"
[ -n "$node_dir" ] || node_dir="$default_node_dir"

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
export PATH="$node_dir/bin:$PATH"
export CI=1
export OAH_TEST_ISOLATED=1
export npm_config_update_notifier=false

cd "$tmp" || exit 91
echo "oah-wsl: testing a temporary copy at $tmp (the real worktree is untouched)" >&2
timeout --kill-after=5s 165s npm test
status=$?
if [ "$status" -eq 124 ]; then
  echo "oah-wsl: npm test timed out inside WSL" >&2
fi
exit "$status"
