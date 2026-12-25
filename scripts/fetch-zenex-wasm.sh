#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p .wasm-cache
download="$(mktemp .wasm-cache/download.XXXXXX)"
trap 'rm -f "$download"' EXIT
record=deployments/testnet.json
hashes='{}'
if command -v sha256sum >/dev/null; then
  checksum=(sha256sum)
else
  checksum=(shasum -a 256)
fi

for name in oracle treasury market strategy-vault factory market-router; do
  repo=zenex-contracts
  if [[ "$name" == market-router ]]; then
    repo=zenex-util-contracts
  fi
  tag="v1.0.0_${name}_cli27.0.0"
  asset="${name}_v1.0.0.wasm"
  path=".wasm-cache/$asset"
  file="$path"
  if [[ ! -f "$path" || "${FORCE_DOWNLOAD:-0}" == 1 ]]; then
    echo "Downloading $asset..." >&2
    file="$download"
    curl -fsSL --retry 3 --max-time 60 "https://github.com/zenex-trade/$repo/releases/download/$tag/$asset" -o "$file"
  fi

  digest="$("${checksum[@]}" "$file" | awk '{print $1}')"
  if [[ -f "$record" ]]; then
    expected="$(jq -er --arg name "$name" '.zenex.wasmSha256[$name]' "$record")"
    if [[ "$digest" != "$expected" ]]; then
      echo "SHA-256 mismatch for $asset: expected $expected, got $digest" >&2
      exit 1
    fi
  fi
  if [[ "$file" == "$download" ]]; then
    mv "$download" "$path"
  fi
  hashes="$(jq -c --arg name "$name" --arg digest "$digest" '.[$name] = $digest' <<<"$hashes")"
done
echo "$hashes"
