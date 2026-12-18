#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PATH="/opt/homebrew/opt/rustup/bin:$PATH"

NETWORK="testnet"
DEPLOYER_IDENTITY="${DEPLOYER_IDENTITY:-redline-deployer}"
CACHE_DIR="$ROOT_DIR/.wasm-cache"
LOCAL_DIR="$ROOT_DIR/.local"
SIGNER_FILE="$LOCAL_DIR/report-signer.json"
OUT_FILE="$ROOT_DIR/deployments/testnet.json"

USDC_TOKEN="CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU"
FEED_ID="000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a"
VAULT_NAME="Redline XLM USDC Vault"
VAULT_SYMBOL="rvXLMUSDC"

if [[ -f "$OUT_FILE" && "${FORCE_REDEPLOY:-0}" != "1" ]]; then
  echo "Deployment record already exists at $OUT_FILE (set FORCE_REDEPLOY=1 to redeploy)."
  cat "$OUT_FILE"
  exit 0
fi

mkdir -p "$CACHE_DIR" "$LOCAL_DIR" "$ROOT_DIR/deployments"

# 1. Ensure deployer key exists and is funded on testnet.
if ! DEPLOYER_ADDR="$(stellar keys address "$DEPLOYER_IDENTITY" 2>/dev/null)"; then
  echo "Generating and funding deployer key '$DEPLOYER_IDENTITY' on $NETWORK..."
  stellar keys generate --fund "$DEPLOYER_IDENTITY" --network "$NETWORK"
  DEPLOYER_ADDR="$(stellar keys address "$DEPLOYER_IDENTITY")"
fi
echo "Deployer ($DEPLOYER_IDENTITY): $DEPLOYER_ADDR"

# 2. Ensure ed25519 report signer exists in gitignored .local/.
if [[ ! -f "$SIGNER_FILE" ]]; then
  echo "Generating ed25519 report signer key in $SIGNER_FILE..."
  node --input-type=module -e '
    import { randomBytes } from "node:crypto";
    import { writeFileSync } from "node:fs";
    import { Keypair } from "@stellar/stellar-sdk";
    const seed = randomBytes(32);
    const kp = Keypair.fromRawEd25519Seed(seed);
    const data = {
      seedHex: seed.toString("hex"),
      publicKeyHex: Buffer.from(kp.rawPublicKey()).toString("hex"),
      stellarPublicKey: kp.publicKey(),
    };
    writeFileSync(process.argv[1], JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  ' "$SIGNER_FILE"
fi
SIGNER_PUBKEY_HEX="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).publicKeyHex)' "$SIGNER_FILE")"
echo "Report signer pubkey: $SIGNER_PUBKEY_HEX"

# 3. Download unmodified Zenex v1.0.0 release WASMs.
download_wasm() {
  local repo="$1"
  local tag="$2"
  local asset="$3"
  if [[ ! -f "$CACHE_DIR/$asset" || "${FORCE_DOWNLOAD:-0}" == "1" ]]; then
    echo "Downloading $asset from $repo@$tag..."
    gh release download "$tag" -R "$repo" -p "$asset" -D "$CACHE_DIR" --clobber
  fi
}

download_wasm "zenex-trade/zenex-contracts" "v1.0.0_oracle_cli27.0.0" "oracle_v1.0.0.wasm"
download_wasm "zenex-trade/zenex-contracts" "v1.0.0_treasury_cli27.0.0" "treasury_v1.0.0.wasm"
download_wasm "zenex-trade/zenex-contracts" "v1.0.0_market_cli27.0.0" "market_v1.0.0.wasm"
download_wasm "zenex-trade/zenex-contracts" "v1.0.0_strategy-vault_cli27.0.0" "strategy-vault_v1.0.0.wasm"
download_wasm "zenex-trade/zenex-contracts" "v1.0.0_factory_cli27.0.0" "factory_v1.0.0.wasm"
download_wasm "zenex-trade/zenex-util-contracts" "v1.0.0_market-router_cli27.0.0" "market-router_v1.0.0.wasm"

sha256_file() {
  shasum -a 256 "$1" | awk '{print $1}'
}

SHA_ORACLE="$(sha256_file "$CACHE_DIR/oracle_v1.0.0.wasm")"
SHA_TREASURY="$(sha256_file "$CACHE_DIR/treasury_v1.0.0.wasm")"
SHA_MARKET="$(sha256_file "$CACHE_DIR/market_v1.0.0.wasm")"
SHA_VAULT="$(sha256_file "$CACHE_DIR/strategy-vault_v1.0.0.wasm")"
SHA_FACTORY="$(sha256_file "$CACHE_DIR/factory_v1.0.0.wasm")"
SHA_ROUTER="$(sha256_file "$CACHE_DIR/market-router_v1.0.0.wasm")"

# 4. Build our verifier WASM.
echo "Building redline-verifier..."
stellar contract build --package redline-verifier
VERIFIER_WASM="$ROOT_DIR/target/wasm32v1-none/release/redline_verifier.wasm"

# Helper: run a stellar CLI command, capture stdout into RESULT_OUT and last tx hash into RESULT_TX.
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

echo "Step 1/7: Deploying Redline verifier..."
run_stellar stellar contract deploy \
  --wasm "$VERIFIER_WASM" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  --admin "$DEPLOYER_ADDR" \
  --signer "$SIGNER_PUBKEY_HEX"
VERIFIER_ID="$RESULT_OUT"
TX_VERIFIER="$RESULT_TX"
echo "  verifier=$VERIFIER_ID tx=$TX_VERIFIER"

echo "Step 2/7: Deploying Zenex oracle (unmodified v1.0.0)..."
run_stellar stellar contract deploy \
  --wasm "$CACHE_DIR/oracle_v1.0.0.wasm" \
  --optimize=false \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  --owner "$DEPLOYER_ADDR" \
  --verifier "$VERIFIER_ID" \
  --trade_staleness 15 \
  --close_staleness 60 \
  --spread_reduction_factor 500000000000000000
ORACLE_ID="$RESULT_OUT"
TX_ORACLE="$RESULT_TX"
echo "  oracle=$ORACLE_ID tx=$TX_ORACLE"

echo "Step 3/7: Deploying Zenex treasury (unmodified v1.0.0)..."
run_stellar stellar contract deploy \
  --wasm "$CACHE_DIR/treasury_v1.0.0.wasm" \
  --optimize=false \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  --owner "$DEPLOYER_ADDR" \
  --rate 300000000000000000
TREASURY_ID="$RESULT_OUT"
TX_TREASURY="$RESULT_TX"
echo "  treasury=$TREASURY_ID tx=$TX_TREASURY"

echo "Step 4/7: Uploading Zenex market and strategy-vault WASMs (unmodified v1.0.0)..."
run_stellar stellar contract upload \
  --wasm "$CACHE_DIR/market_v1.0.0.wasm" \
  --optimize=false \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK"
MARKET_WASM_HASH="$RESULT_OUT"
TX_UPLOAD_MARKET="$RESULT_TX"
echo "  market_wasm_hash=$MARKET_WASM_HASH tx=$TX_UPLOAD_MARKET"

run_stellar stellar contract upload \
  --wasm "$CACHE_DIR/strategy-vault_v1.0.0.wasm" \
  --optimize=false \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK"
VAULT_WASM_HASH="$RESULT_OUT"
TX_UPLOAD_VAULT="$RESULT_TX"
echo "  vault_wasm_hash=$VAULT_WASM_HASH tx=$TX_UPLOAD_VAULT"

echo "Step 5/7: Deploying Zenex factory (unmodified v1.0.0)..."
INIT_META_JSON="{\"market_hash\":\"$MARKET_WASM_HASH\",\"treasury\":\"$TREASURY_ID\",\"vault_hash\":\"$VAULT_WASM_HASH\"}"
run_stellar stellar contract deploy \
  --wasm "$CACHE_DIR/factory_v1.0.0.wasm" \
  --optimize=false \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  --owner "$DEPLOYER_ADDR" \
  --init_meta "$INIT_META_JSON"
FACTORY_ID="$RESULT_OUT"
TX_FACTORY="$RESULT_TX"
echo "  factory=$FACTORY_ID tx=$TX_FACTORY"

echo "Step 6/7: Deploying market and vault via factory.deploy..."
MARKET_SALT="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
CONFIG_JSON='{
  "adl_clear_target": "400000000000000000",
  "adl_max_pnl": "550000000000000000",
  "borrow_rate": "15854895992",
  "deposit_fee": "1000000000000000",
  "exec_fee": "100000",
  "fee_dom": "600000000000000",
  "fee_non_dom": "400000000000000",
  "funding_decrease": "36885",
  "funding_increase": "885267",
  "funding_max": "6373921868",
  "funding_min": "317097920",
  "impact_scalar": "100000000000000",
  "increased_borrow_rate": "15854895992",
  "init_margin": "50000000000000000",
  "keeper_rate": "100000000000000000",
  "liq_fee": "5000000000000000",
  "maintenance_margin": "20000000000000000",
  "max_open_interest": "500000000000",
  "max_pnl_trader": "900000000000000000",
  "max_pnl_withdraw": "150000000000000000",
  "max_position_notional": "250000000000",
  "max_util_open": "800000000000000000",
  "max_util_withdraw": "900000000000000000",
  "max_vault_balance": "1000000000000",
  "min_deposit": "10000000",
  "min_order_margin": "10000000",
  "min_order_notional": "10000000",
  "min_position_notional": "10000000",
  "notional_lock": 30,
  "redeem_fee": "2500000000000000",
  "redeem_lock": 3600,
  "target_util": "800000000000000000",
  "threshold_decrease_funding": "0",
  "threshold_stable_funding": "40000000000000000"
}'

run_stellar stellar contract invoke \
  --id "$FACTORY_ID" \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK" \
  -- \
  deploy \
  --admin "$DEPLOYER_ADDR" \
  --salt "$MARKET_SALT" \
  --token "$USDC_TOKEN" \
  --oracle "$ORACLE_ID" \
  --feed_id "$FEED_ID" \
  --config "$CONFIG_JSON" \
  --vault_name "$VAULT_NAME" \
  --vault_symbol "$VAULT_SYMBOL"
DEPLOY_PAIR_JSON="$RESULT_OUT"
TX_MARKET_VAULT="$RESULT_TX"
MARKET_ID="$(node -e 'const [m] = JSON.parse(process.argv[1]); console.log(m);' "$DEPLOY_PAIR_JSON")"
VAULT_ID="$(node -e 'const [, v] = JSON.parse(process.argv[1]); console.log(v);' "$DEPLOY_PAIR_JSON")"
echo "  market=$MARKET_ID vault=$VAULT_ID tx=$TX_MARKET_VAULT"

echo "Step 7/7: Deploying Zenex market-router (unmodified v1.0.0)..."
run_stellar stellar contract deploy \
  --wasm "$CACHE_DIR/market-router_v1.0.0.wasm" \
  --optimize=false \
  --source-account "$DEPLOYER_IDENTITY" \
  --network "$NETWORK"
ROUTER_ID="$RESULT_OUT"
TX_ROUTER="$RESULT_TX"
echo "  router=$ROUTER_ID tx=$TX_ROUTER"

# Write deployments/testnet.json
OUT_FILE="$OUT_FILE" \
USDC_TOKEN="$USDC_TOKEN" \
FEED_ID="$FEED_ID" \
SIGNER_PUBKEY_HEX="$SIGNER_PUBKEY_HEX" \
SHA_ORACLE="$SHA_ORACLE" \
SHA_TREASURY="$SHA_TREASURY" \
SHA_MARKET="$SHA_MARKET" \
SHA_VAULT="$SHA_VAULT" \
SHA_FACTORY="$SHA_FACTORY" \
SHA_ROUTER="$SHA_ROUTER" \
VERIFIER_ID="$VERIFIER_ID" \
ORACLE_ID="$ORACLE_ID" \
TREASURY_ID="$TREASURY_ID" \
FACTORY_ID="$FACTORY_ID" \
MARKET_ID="$MARKET_ID" \
VAULT_ID="$VAULT_ID" \
ROUTER_ID="$ROUTER_ID" \
TX_VERIFIER="$TX_VERIFIER" \
TX_ORACLE="$TX_ORACLE" \
TX_TREASURY="$TX_TREASURY" \
TX_UPLOAD_MARKET="$TX_UPLOAD_MARKET" \
TX_UPLOAD_VAULT="$TX_UPLOAD_VAULT" \
TX_FACTORY="$TX_FACTORY" \
TX_MARKET_VAULT="$TX_MARKET_VAULT" \
TX_ROUTER="$TX_ROUTER" \
node -e '
  const fs = require("node:fs");
  const env = process.env;
  const txs = {};
  for (const [k, v] of [
    ["verifier", env.TX_VERIFIER],
    ["oracle", env.TX_ORACLE],
    ["treasury", env.TX_TREASURY],
    ["uploadMarket", env.TX_UPLOAD_MARKET],
    ["uploadVault", env.TX_UPLOAD_VAULT],
    ["factory", env.TX_FACTORY],
    ["deployMarket", env.TX_MARKET_VAULT],
    ["router", env.TX_ROUTER],
  ]) {
    if (v) txs[k] = v;
  }
  const record = {
    network: "testnet",
    deployedAt: new Date().toISOString(),
    zenex: {
      release: "v1.0.0",
      wasmSha256: {
        oracle: env.SHA_ORACLE,
        treasury: env.SHA_TREASURY,
        market: env.SHA_MARKET,
        "strategy-vault": env.SHA_VAULT,
        factory: env.SHA_FACTORY,
        "market-router": env.SHA_ROUTER,
      },
    },
    token: env.USDC_TOKEN,
    feedId: env.FEED_ID,
    signerPublicKey: env.SIGNER_PUBKEY_HEX,
    contracts: {
      verifier: env.VERIFIER_ID,
      oracle: env.ORACLE_ID,
      treasury: env.TREASURY_ID,
      factory: env.FACTORY_ID,
      market: env.MARKET_ID,
      vault: env.VAULT_ID,
      router: env.ROUTER_ID,
    },
    oracleKind: "zenex",
    txs,
  };
  fs.writeFileSync(env.OUT_FILE, JSON.stringify(record, null, 2) + "\n");
'

echo "Wrote deployment record to $OUT_FILE"
cat "$OUT_FILE"
