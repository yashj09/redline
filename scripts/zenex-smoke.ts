import { assertTestnet } from "../packages/core/src/stellar.js";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  parseFeedId,
  parsePrice18,
  parseUnixSeconds,
  type FeedId,
  type UnixSeconds,
} from "../packages/core/src/domain.js";
import { encodeReport, reportAt, signReport } from "../packages/core/src/report.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const RPC_URL = "https://soroban-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const server = new rpc.Server(RPC_URL);

const USDC_ISSUER = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
const USDC_ASSET = new Asset("USDC", USDC_ISSUER);
const DEPLOYER_IDENTITY = process.env.DEPLOYER_IDENTITY ?? "redline-deployer";

const ORDER_KIND_MARKET_INCREASE = 0;
const ORDER_KIND_MARKET_DECREASE = 3;
const MAX_I128 = (1n << 127n) - 1n;
const STROOPS = 10_000_000n;

// Realistic XLM/USD prices at 18 decimals.
const BASE_PRICE = 250_000_000_000_000_000n; // $0.2500
const BASE_BID = 249_900_000_000_000_000n;
const BASE_ASK = 250_100_000_000_000_000n;

// Adverse crash price (-6% from $0.2500 -> $0.2350) to breach 2% maintenance on a ~16.7x long.
const CRASH_PRICE = 235_000_000_000_000_000n; // $0.2350
const CRASH_BID = 234_900_000_000_000_000n;
const CRASH_ASK = 235_100_000_000_000_000n;

interface Signer {
  address: string;
  sign(tx: Transaction): Transaction;
}

function keypairSigner(kp: Keypair): Signer {
  return {
    address: kp.publicKey(),
    sign(tx) {
      tx.sign(kp);
      return tx;
    },
  };
}

function stellarCliSigner(identity: string): Signer {
  const address = execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim();
  return {
    address,
    sign(tx) {
      const signedXdr = execFileSync(
        "stellar",
        ["tx", "sign", "--network", "testnet", "--sign-with-key", identity],
        { input: tx.toXDR(), encoding: "utf8" },
      ).trim();
      return TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction;
    },
  };
}

const scAddress = (id: string) => new Address(id).toScVal();
const scI128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const scU32 = (v: number) => nativeToScVal(v, { type: "u32" });
const scBool = (v: boolean) => xdr.ScVal.scvBool(v);
const scBytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const scStruct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })),
  );

async function latestLedgerCloseTime(): Promise<{ sequence: number; closeTime: UnixSeconds }> {
  const latest = await server.getLatestLedger();
  const ledgers = await server.getLedgers({
    startLedger: latest.sequence,
    pagination: { limit: 1 },
  });
  const first = ledgers.ledgers[0];
  if (!first) {
    throw new Error(`Could not fetch ledger close time for sequence ${latest.sequence}`);
  }
  return {
    sequence: latest.sequence,
    closeTime: parseUnixSeconds(Number(first.ledgerCloseTime)),
  };
}

async function buildSignedPrice(
  feedId: FeedId,
  seed: Uint8Array,
  price: bigint,
  bid: bigint,
  ask: bigint,
): Promise<{ signed: Uint8Array; closeTime: UnixSeconds }> {
  const { closeTime } = await latestLedgerCloseTime();
  const fields = reportAt(
    {
      feedId,
      price: parsePrice18(price),
      bid: parsePrice18(bid),
      ask: parsePrice18(ask),
      observedAt: closeTime,
      source: "live",
    },
    closeTime,
  );
  const body = encodeReport(fields);
  return { signed: signReport(body, seed), closeTime };
}

async function readContract<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const dummy = Keypair.random().publicKey();
  const tx = new TransactionBuilder(new Account(dummy, "0"), {
    fee: "1000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulate ${contractId}.${method} failed: ${sim.error}`);
  }
  if (!sim.result) {
    throw new Error(`Simulate ${contractId}.${method} returned no result`);
  }
  return scValToNative(sim.result.retval) as T;
}

async function sendAndCheck(signer: Signer, label: string, op: xdr.Operation, classic = false): Promise<string> {
  const acct = await server.getAccount(signer.address);
  const built = new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(120)
    .build();
  let prepared: Transaction;
  if (classic) {
    prepared = built;
  } else {
    // Router calls market.create_order(user, ...) which requires non-root auth.
    const sim = await server.simulateTransaction(built, undefined, "record_allow_nonroot");
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`${label} simulation failed: ${sim.error}`);
    }
    prepared = rpc.assembleTransaction(built, sim).build() as Transaction;
  }
  const signed = signer.sign(prepared);
  assertTestnet(signed.networkPassphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`${label} sendTransaction=${sent.status}: ${JSON.stringify(sent.errorResult?.result.type)}`);
  }
  const polled = await server.pollTransaction(sent.hash, { attempts: 45 });
  // Explicitly verify with RPC getTransaction as required by the gate.
  const txInfo = await server.getTransaction(sent.hash);
  console.log(`[gate] ${label}: tx=${sent.hash} getTransaction=${txInfo.status} ledger=${"ledger" in txInfo ? txInfo.ledger : "n/a"}`);
  if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS || txInfo.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`${label} did not succeed: poll=${polled.status} getTransaction=${txInfo.status} (${sent.hash})`);
  }
  return sent.hash;
}

function makeCreateOrderCall(
  marketId: string,
  user: string,
  isLong: boolean,
  kind: number,
  notional: bigint,
  margin: bigint,
  priceBound: bigint,
  expiration: number,
): xdr.ScVal {
  return scStruct({
    args: xdr.ScVal.scvVec([
      scAddress(user),
      scBool(isLong),
      scU32(kind),
      scI128(notional),
      scI128(margin),
      scI128(0n), // trigger_price
      scI128(priceBound),
      scU32(expiration),
    ]),
    contract: scAddress(marketId),
    func: xdr.ScVal.scvSymbol("create_order"),
  });
}

async function fundFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${await res.text()}`);
  }
}

async function waitForLedgerTimePast(targetUnixSec: number): Promise<void> {
  while (true) {
    const { sequence, closeTime } = await latestLedgerCloseTime();
    if (closeTime > targetUnixSec) {
      console.log(`Ledger ${sequence} closeTime=${closeTime} > unlocks_at=${targetUnixSec}; proceeding.`);
      return;
    }
    const remaining = targetUnixSec - closeTime + 1;
    const sleepMs = Math.min(Math.max(remaining, 3), 8) * 1000;
    console.log(`Waiting for notional_lock (ledger closeTime=${closeTime}, unlocks_at=${targetUnixSec}, ~${remaining}s)...`);
    await new Promise((r) => setTimeout(r, sleepMs));
  }
}

interface ZenexPosition {
  notional: bigint;
  margin: bigint;
  tokens: bigint;
  unlocks_at: bigint;
  locked_notional: bigint;
  priced_at: bigint;
}

async function main(): Promise<void> {
  const deploymentPath = resolve(repoRoot, "deployments/testnet.json");
  const deployment = JSON.parse(readFileSync(deploymentPath, "utf8"));
  const signerFile = JSON.parse(readFileSync(resolve(repoRoot, ".local/report-signer.json"), "utf8"));
  const reportSeed = Uint8Array.from(Buffer.from(signerFile.seedHex, "hex"));

  const feedId = parseFeedId(deployment.feedId);
  const usdcSac: string = deployment.token;
  const marketId: string = deployment.contracts.market;
  const routerId: string = deployment.contracts.router;
  const vaultId: string = deployment.contracts.vault;

  const deployer = stellarCliSigner(DEPLOYER_IDENTITY);

  const vaultBal = await readContract<bigint>(usdcSac, "balance", scAddress(vaultId));
  const deployerBal = await readContract<bigint>(usdcSac, "balance", scAddress(deployer.address));
  console.log(`Vault USDC:    ${(Number(vaultBal) / 1e7).toFixed(2)} USDC`);
  console.log(`Deployer USDC: ${(Number(deployerBal) / 1e7).toFixed(2)} USDC`);
  if (vaultBal < 1000n * STROOPS) {
    throw new Error("Vault has < 1,000 USDC; run scripts/seed-vault.ts first.");
  }

  // (a) Open a 30 USDC notional long at 3x (10 USDC margin) through the router.
  console.log("\n--- Gate (a): Open long via router.create_and_fill ---");
  const openPrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const openCall = makeCreateOrderCall(
    marketId,
    deployer.address,
    true,
    ORDER_KIND_MARKET_INCREASE,
    30n * STROOPS, // 30 USDC notional
    10n * STROOPS, // 10 USDC margin (3x)
    300_000_000_000_000_000n, // $0.30 max execution price
    openPrice.closeTime + 300,
  );
  const txGateOpenLong = await sendAndCheck(
    deployer,
    "gate.openLong(30 USDC @ 3x)",
    new Contract(routerId).call(
      "create_and_fill",
      xdr.ScVal.scvVec([openCall]),
      scAddress(deployer.address),
      scAddress(deployer.address),
      scBytes(openPrice.signed),
    ),
  );

  const longPos = await readContract<ZenexPosition>(
    marketId,
    "get_position",
    scAddress(deployer.address),
    scBool(true),
  );
  console.log("Opened long position:", {
    notional: Number(longPos.notional) / 1e7,
    margin: Number(longPos.margin) / 1e7,
    unlocks_at: Number(longPos.unlocks_at),
  });
  if (longPos.notional <= 0n) {
    throw new Error("Expected non-zero long position after open");
  }

  // (b) Wait past the 30s notional lock and fully close through the router.
  console.log("\n--- Gate (b): Wait past notional_lock and full close via router.create_and_fill ---");
  await waitForLedgerTimePast(Number(longPos.unlocks_at));

  const closePrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const closeCall = makeCreateOrderCall(
    marketId,
    deployer.address,
    true,
    ORDER_KIND_MARKET_DECREASE,
    MAX_I128, // full close
    0n,
    200_000_000_000_000_000n, // $0.20 min execution price
    closePrice.closeTime + 300,
  );
  const txGateCloseLong = await sendAndCheck(
    deployer,
    "gate.closeLong(full)",
    new Contract(routerId).call(
      "create_and_fill",
      xdr.ScVal.scvVec([closeCall]),
      scAddress(deployer.address),
      scAddress(deployer.address),
      scBytes(closePrice.signed),
    ),
  );

  let closedConfirmed = false;
  try {
    const afterClose = await readContract<ZenexPosition>(
      marketId,
      "get_position",
      scAddress(deployer.address),
      scBool(true),
    );
    closedConfirmed = afterClose.notional === 0n;
  } catch {
    // PositionNotFound (720) confirms full close.
    closedConfirmed = true;
  }
  if (!closedConfirmed) {
    throw new Error("Long position was not fully closed");
  }
  console.log("Long position fully closed.");

  // (c) Open a separate high-leverage position from a second account, push price adversely, liquidate.
  console.log("\n--- Gate (c): High-leverage open, adverse price push, permissionless liquidation ---");
  const traderKp = Keypair.random();
  const trader = keypairSigner(traderKp);
  console.log(`Funding second trader account ${trader.address} for liquidation gate...`);
  await fundFriendbot(trader.address);
  const txTraderTrust = await sendAndCheck(
    trader,
    "gate.trader.changeTrust(USDC)",
    Operation.changeTrust({ asset: USDC_ASSET }),
    true,
  );
  const txFundTrader = await sendAndCheck(
    deployer,
    "gate.fundTrader(10 USDC)",
    new Contract(usdcSac).call(
      "transfer",
      scAddress(deployer.address),
      scAddress(trader.address),
      scI128(10n * STROOPS),
    ),
  );

  // 50 USDC notional with 3 USDC margin (~16.7x, 6% margin vs 5% init / 2% maint).
  const hiLevPrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const hiLevCall = makeCreateOrderCall(
    marketId,
    trader.address,
    true,
    ORDER_KIND_MARKET_INCREASE,
    50n * STROOPS,
    3n * STROOPS,
    300_000_000_000_000_000n,
    hiLevPrice.closeTime + 300,
  );
  const txGateOpenHighLev = await sendAndCheck(
    trader,
    "gate.openHighLevLong(50 USDC @ ~16.7x)",
    new Contract(routerId).call(
      "create_and_fill",
      xdr.ScVal.scvVec([hiLevCall]),
      scAddress(trader.address),
      scAddress(trader.address),
      scBytes(hiLevPrice.signed),
    ),
  );

  const hiPos = await readContract<ZenexPosition>(
    marketId,
    "get_position",
    scAddress(trader.address),
    scBool(true),
  );
  console.log("Opened high-leverage long position:", {
    notional: Number(hiPos.notional) / 1e7,
    margin: Number(hiPos.margin) / 1e7,
  });

  // Push price down -6% ($0.2500 -> $0.2350) and liquidate permissionlessly from deployer keeper.
  const crashReport = await buildSignedPrice(feedId, reportSeed, CRASH_PRICE, CRASH_BID, CRASH_ASK);
  const txGateLiquidate = await sendAndCheck(
    deployer,
    "gate.executeLiquidation(price=$0.2350)",
    new Contract(marketId).call(
      "execute_liquidation",
      scAddress(deployer.address),
      scAddress(trader.address),
      scBool(true),
      scBytes(crashReport.signed),
    ),
  );

  let liqConfirmed = false;
  try {
    const afterLiq = await readContract<ZenexPosition>(
      marketId,
      "get_position",
      scAddress(trader.address),
      scBool(true),
    );
    liqConfirmed = afterLiq.notional === 0n;
  } catch {
    liqConfirmed = true;
  }
  if (!liqConfirmed) {
    throw new Error("High-leverage position was not liquidated");
  }
  console.log("High-leverage position liquidated cleanly!");

  // Record gate tx hashes in deployments/testnet.json under txs.
  deployment.txs = {
    ...deployment.txs,
    gateOpenLong: txGateOpenLong,
    gateCloseLong: txGateCloseLong,
    gateTraderTrust: txTraderTrust,
    gateFundTrader: txFundTrader,
    gateOpenHighLev: txGateOpenHighLev,
    gateLiquidate: txGateLiquidate,
  };
  writeFileSync(deploymentPath, JSON.stringify(deployment, null, 2) + "\n");
  console.log(`\nUpdated ${deploymentPath} with verified gate tx hashes.`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
