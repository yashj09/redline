#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PATH="/opt/homebrew/opt/rustup/bin:$PATH"

NETWORK="testnet"
DEPLOYMENTS_FILE="$ROOT_DIR/deployments/testnet.json"
DEPLOYER_IDENTITY="${DEPLOYER_IDENTITY:-redline-deployer}"

if [[ ! -f "$DEPLOYMENTS_FILE" ]]; then
  echo "Missing $DEPLOYMENTS_FILE. Run scripts/deploy-zenex.sh first." >&2
  exit 1
fi

if ! DEPLOYER_ADDR="$(stellar keys address "$DEPLOYER_IDENTITY" 2>/dev/null)"; then
  echo "Deployer identity '$DEPLOYER_IDENTITY' not found in stellar keystore." >&2
  exit 1
fi

echo "Deployer ($DEPLOYER_IDENTITY): $DEPLOYER_ADDR" >&2

echo "Building redline-adopter..." >&2
stellar contract build --package redline-adopter >&2
ADOPTER_WASM="$ROOT_DIR/target/wasm32v1-none/release/redline_adopter.wasm"

RESULT_OUT=""
RESULT_TX=""
run_stellar() {
  local tmp_out tmp_err
  tmp_out="$(mktemp)"
  tmp_err="$(mktemp)"
  if ! "$@" >"$tmp_out" 2>"$tmp_err"; then
    cat "$tmp_err" >&2
    cat "$tmp_out" >&2
    rm -f "$tmp_out" "$tmp_err"
    return 1
  fi
  RESULT_OUT="$(tr -d '\r' <"$tmp_out" | tail -n 1 | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  RESULT_TX="$(grep -Eo 'Signing transaction: [0-9a-f]{64}' "$tmp_err" | tail -n 1 | awk '{print $3}' || true)"
  cat "$tmp_err" >&2
  rm -f "$tmp_out" "$tmp_err"
}

echo "Uploading redline-adopter WASM..." >&2
run_stellar stellar contract upload \
  --wasm "$ADOPTER_WASM" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK"
ADOPTER_WASM_HASH="$RESULT_OUT"
TX_UPLOAD="$RESULT_TX"
echo "  adopterWasmHash=$ADOPTER_WASM_HASH tx=${TX_UPLOAD:-cached}" >&2

echo "Deploying shared redline-adopter contract..." >&2
run_stellar stellar contract deploy \
  --wasm-hash "$ADOPTER_WASM_HASH" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK"
ADOPTER_ID="$RESULT_OUT"
TX_DEPLOY="$RESULT_TX"
echo "  adopter=$ADOPTER_ID tx=$TX_DEPLOY" >&2

DEPLOYMENTS_FILE="$DEPLOYMENTS_FILE" \
ADOPTER_ID="$ADOPTER_ID" \
TX_UPLOAD="$TX_UPLOAD" \
TX_DEPLOY="$TX_DEPLOY" \
node -e '
  const fs = require("node:fs");
  const env = process.env;
  const record = JSON.parse(fs.readFileSync(env.DEPLOYMENTS_FILE, "utf8"));
  record.contracts = {
    ...(record.contracts ?? {}),
    adopter: env.ADOPTER_ID,
  };
  record.txs = {
    ...(record.txs ?? {}),
    ...(env.TX_UPLOAD ? { uploadAdopter: env.TX_UPLOAD } : {}),
    ...(env.TX_DEPLOY ? { deployAdopter: env.TX_DEPLOY } : {}),
  };
  fs.writeFileSync(env.DEPLOYMENTS_FILE, JSON.stringify(record, null, 2) + "\n");
'

echo "Updated $DEPLOYMENTS_FILE (contracts.adopter = $ADOPTER_ID)" >&2
echo "$ADOPTER_ID"
