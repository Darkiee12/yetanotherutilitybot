#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/worker/src/features/gist/pkg"

cargo build \
  --manifest-path "${ROOT_DIR}/Cargo.toml" \
  -p gistcord-core \
  --target wasm32-unknown-unknown \
  --release

mkdir -p "${OUT_DIR}"
wasm-bindgen \
  --target web \
  --out-dir "${OUT_DIR}" \
  "${ROOT_DIR}/target/wasm32-unknown-unknown/release/gistcord_core.wasm"

if command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt -Oz "${OUT_DIR}/gistcord_core_bg.wasm" -o "${OUT_DIR}/gistcord_core_bg.wasm"
fi

ls -lh "${OUT_DIR}/gistcord_core_bg.wasm"
