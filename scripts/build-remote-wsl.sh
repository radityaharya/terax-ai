#!/usr/bin/env bash
# Builds the static (musl) terax-remote agent inside WSL for Windows hosts.
# Usage: build-remote-wsl.sh <repo-root-in-wsl> <target> <release|debug>
set -euo pipefail
root="$1"
target="$2"
profile="$3"
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${TERAX_REMOTE_WSL_TARGET_DIR:-$HOME/.cache/terax-remote-target}"

rustup target add "$target" >/dev/null
if [[ "$target" == *musl* ]]; then
  if ! command -v zig >/dev/null; then
    command -v uv >/dev/null || { echo "zig not found; install zig or uv (https://docs.astral.sh/uv/)" >&2; exit 1; }
    uv tool install ziglang >/dev/null
    ln -sf "$(find "$HOME/.local/share/uv/tools/ziglang" -type f -name zig | head -1)" "$HOME/.local/bin/zig"
  fi
  command -v cargo-zigbuild >/dev/null || cargo install --locked cargo-zigbuild
  build=(cargo zigbuild)
else
  build=(cargo build)
fi

args=(--locked --manifest-path "$root/src-tauri/Cargo.toml" -p terax-remote --bin terax-remote --target "$target")
[[ "$profile" == release ]] && args+=(--release)
"${build[@]}" "${args[@]}"

install -m755 "$CARGO_TARGET_DIR/$target/$profile/terax-remote" "$root/src-tauri/binaries/terax-remote-$target"
