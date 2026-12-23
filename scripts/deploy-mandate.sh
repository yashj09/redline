#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PATH="/opt/homebrew/opt/rustup/bin:$PATH"

NETWORK="testnet"
RPC_URL="https://soroban-testnet.stellar.org"
DEPLOYMENTS_FILE="$ROOT_DIR/deployments/testnet.json"

INSTANCE_NAME="${1:-${INSTANCE_NAME:-default}}"
OWNER_IDENTITY="${OWNER_IDENTITY:-redline-deployer}"
AGENT_IDENTITY="${AGENT_IDENTITY:-redline-agent}"

MAX_ORDER_NOTIONAL="${MAX_ORDER_NOTIONAL:-200000000}"       # 20 USDC
MAX_POSITION_NOTIONAL="${MAX_POSITION_NOTIONAL:-400000000}" # 40 USDC
MAX_LEVERAGE_BPS="${MAX_LEVERAGE_BPS:-50000}"               # 5x
EXPIRY_OFFSET="${EXPIRY_OFFSET:-50000}"
HEARTBEAT_LEDGERS="${HEARTBEAT_LEDGERS:-12}"
UNWIND_BOUNTY="${UNWIND_BOUNTY:-1000000}"                   # 0.1 USDC
INCLUDE_LENDING="${INCLUDE_LENDING:-0}"
BLEND_V2_POOL="${BLEND_V2_POOL:-CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF}"
BLEND_V2_1_POOL="${BLEND_V2_1_POOL:-CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q}"
PORTAGE_RECEIVER="${PORTAGE_RECEIVER:-CA7YTCXKAXSJKL6LZFNH3R35EONDH2PO2PJXYCP42OIQM2YSZ52MII6E}"

if [[ ! -f "$DEPLOYMENTS_FILE" ]]; then
  echo "Missing $DEPLOYMENTS_FILE. Run scripts/deploy-zenex.sh first." >&2
  exit 1
fi

if ! OWNER_ADDR="$(stellar keys address "$OWNER_IDENTITY" 2>/dev/null)"; then
  echo "Owner identity '$OWNER_IDENTITY' not found in stellar keystore." >&2
  exit 1
fi

if ! AGENT_ADDR="$(stellar keys address "$AGENT_IDENTITY" 2>/dev/null)"; then
  echo "Generating and funding agent identity '$AGENT_IDENTITY' on $NETWORK..." >&2
  stellar keys generate --fund "$AGENT_IDENTITY" --network "$NETWORK"
  AGENT_ADDR="$(stellar keys address "$AGENT_IDENTITY")"
fi

TOKEN_ID="$(node -e 'const d = JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(d.token);' "$DEPLOYMENTS_FILE")"
MARKET_ID="$(node -e 'const d = JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(d.contracts.market);' "$DEPLOYMENTS_FILE")"
ROUTER_ID="$(node -e 'const d = JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(d.contracts.router);' "$DEPLOYMENTS_FILE")"

echo "Owner ($OWNER_IDENTITY): $OWNER_ADDR" >&2
echo "Agent ($AGENT_IDENTITY): $AGENT_ADDR" >&2
echo "Token:  $TOKEN_ID" >&2
echo "Market: $MARKET_ID" >&2
echo "Router: $ROUTER_ID" >&2

if [[ -z "${EXPIRES_AT_LEDGER:-}" ]]; then
  LATEST_LEDGER="$(curl -s -X POST "$RPC_URL" -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' \
    | node -e 'const r = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (!r.result?.sequence) process.exit(1); console.log(r.result.sequence);')"
  EXPIRES_AT_LEDGER="$((LATEST_LEDGER + EXPIRY_OFFSET))"
fi
echo "Expires at ledger: $EXPIRES_AT_LEDGER" >&2

echo "Building redline-mandate..." >&2
stellar contract build --package redline-mandate >&2
MANDATE_WASM="$ROOT_DIR/target/wasm32v1-none/release/redline_mandate.wasm"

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

echo "Uploading redline-mandate WASM..." >&2
run_stellar stellar contract upload \
  --wasm "$MANDATE_WASM" \
  --source-account "$OWNER_IDENTITY" \
  --network "$NETWORK"
WASM_HASH="$RESULT_OUT"
TX_UPLOAD="$RESULT_TX"
echo "  wasmHash=$WASM_HASH tx=${TX_UPLOAD:-cached}" >&2

if [[ "$INCLUDE_LENDING" == "1" ]]; then
  VENUES_JSON="[{\"Perp\": \"$MARKET_ID\"}, {\"Lending\": \"$BLEND_V2_POOL\"}, {\"Lending\": \"$BLEND_V2_1_POOL\"}, {\"Refinancer\": \"$PORTAGE_RECEIVER\"}]"
else
  VENUES_JSON="[{\"Perp\": \"$MARKET_ID\"}]"
fi

LIMITS_JSON="$(cat <<EOF
{
  "expires_at_ledger": $EXPIRES_AT_LEDGER,
  "heartbeat_ledgers": $HEARTBEAT_LEDGERS,
  "max_leverage_bps": $MAX_LEVERAGE_BPS,
  "max_order_notional": "$MAX_ORDER_NOTIONAL",
  "max_position_notional": "$MAX_POSITION_NOTIONAL",
  "unwind_bounty": "$UNWIND_BOUNTY",
  "venues": $VENUES_JSON
}
EOF
)"

echo "Deploying Mandate instance '$INSTANCE_NAME'..." >&2
run_stellar stellar contract deploy \
  --wasm-hash "$WASM_HASH" \
  --source-account "$OWNER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  --owner "$OWNER_ADDR" \
  --agent "$AGENT_ADDR" \
  --token "$TOKEN_ID" \
  --router "$ROUTER_ID" \
  --limits "$LIMITS_JSON"
MANDATE_ID="$RESULT_OUT"
TX_DEPLOY="$RESULT_TX"
echo "  mandate[$INSTANCE_NAME]=$MANDATE_ID tx=$TX_DEPLOY" >&2

DEPLOYMENTS_FILE="$DEPLOYMENTS_FILE" \
INSTANCE_NAME="$INSTANCE_NAME" \
WASM_HASH="$WASM_HASH" \
MANDATE_ID="$MANDATE_ID" \
TX_UPLOAD="$TX_UPLOAD" \
TX_DEPLOY="$TX_DEPLOY" \
node -e '
  const fs = require("node:fs");
  const env = process.env;
  const record = JSON.parse(fs.readFileSync(env.DEPLOYMENTS_FILE, "utf8"));
  const existingMandate = record.mandate ?? {};
  record.mandate = {
    ...existingMandate,
    wasmHash: env.WASM_HASH,
    instances: {
      ...(existingMandate.instances ?? {}),
      [env.INSTANCE_NAME]: env.MANDATE_ID,
    },
  };
  const camelName = env.INSTANCE_NAME
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/^[a-z]/, (c) => c.toUpperCase());
  record.txs = {
    ...(record.txs ?? {}),
    ...(env.TX_UPLOAD ? { mandateUpload: env.TX_UPLOAD } : {}),
    ...(env.TX_DEPLOY ? { [`mandateDeploy${camelName}`]: env.TX_DEPLOY } : {}),
  };
  fs.writeFileSync(env.DEPLOYMENTS_FILE, JSON.stringify(record, null, 2) + "\n");
'

echo "Updated $DEPLOYMENTS_FILE (mandate.instances.$INSTANCE_NAME = $MANDATE_ID)" >&2
echo "$MANDATE_ID"
