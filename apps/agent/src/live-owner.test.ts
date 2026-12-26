import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  StellarClient,
  parseBps,
  parseContractId,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  type AccountId,
} from "@redline/core";
import { Keypair, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import testnet from "../../../deployments/testnet.json";
import { AgentEngine, type AgentEvent } from "./engine.js";
import { makeRepoRoot } from "./practice.test-utils.js";
import { handleApiRequest } from "./router.js";
import { saveKeypairFile, saveMandateConfig } from "./store.js";

const MANDATE = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const MARKET = parseContractId(testnet.contracts.market);
const OWNER = Keypair.random();
const LONG = {
  notional: 100_000_000n, margin: 30_000_000n, tokens: 859_106_529n, unlocks_at: 0n, priced_at: 0n,
  borrowing_idx: 0n, funding_idx: 0n, locked_notional: 0n, decrease_orders: [],
};

let repoRoot: string;
let engine: AgentEngine;
let events: AgentEvent[];
/** What testnet would hold. Nothing here reaches the network. */
let chain: { cash: bigint; owned: bigint; lifecycle: string; long: typeof LONG | null };
let calls: { fn: string; args: unknown[] }[];

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Lands the call, then lets the state poll fire before the engine hears that it landed. */
async function land(op: xdr.Operation) {
  const invoke = (op.body.value as xdr.InvokeHostFunctionOp).hostFunction.value as xdr.InvokeContractArgs;
  const call = { fn: String(invoke.functionName), args: invoke.args.map(scValToNative) };
  calls.push(call);
  if (call.fn === "withdraw") {
    const amount = call.args[0] as bigint;
    chain.cash -= amount;
    chain.owned += amount;
  } else if (call.fn === "kill") {
    chain.lifecycle = "Killed";
  } else if (call.fn === "unwind") {
    chain.owned += chain.cash + (chain.long?.margin ?? 0n);
    Object.assign(chain, { cash: 0n, long: null, lifecycle: "Unwound" });
  }
  vi.advanceTimersByTime(4_000);
  await settle();
  return { txHash: parseTxHash("a".repeat(64)), status: "SUCCESS" as const };
}

async function post(path: string, body: Record<string, unknown>) {
  const reply = await handleApiRequest(engine, {
    method: "POST", path, query: new URLSearchParams(), readBody: async () => body,
  });
  return { status: reply.status, body: reply.body as any };
}
const act = (kind: string, extra: Record<string, unknown> = {}) =>
  post("/api/owner/actions", { kind, mandateId: MANDATE, ...extra });
const row = () => engine.getState().strategies[0]!;

beforeEach(async () => {
  repoRoot = makeRepoRoot();
  mkdirSync(join(repoRoot, ".local"));
  writeFileSync(join(repoRoot, ".local/report-signer.json"), JSON.stringify({ seedHex: "11".repeat(32) }));
  const agent = Keypair.random();
  saveKeypairFile(join(repoRoot, ".local/agent-key.json"), agent);
  saveKeypairFile(join(repoRoot, ".local/demo-owner.json"), OWNER);
  saveMandateConfig(repoRoot, {
    mandateId: MANDATE, strategy: parseStrategyId("trend-follower"), strategyKind: "trend", runMode: "live",
    lossLimits: { maxDailyLoss: parseTokenAmount(5_000_000n), maxDrawdownBps: parseBps(250) },
    createdAt: parseUnixSeconds(1), armedAtEquity: parseTokenAmount(200_000_000n),
  });

  chain = { cash: 169_900_000n, owned: 300_000_000n, lifecycle: "Active", long: LONG };
  calls = [];
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => Response.json({ bids: [{ price: "0.1164" }], asks: [{ price: "0.1164" }] }));
  vi.spyOn(rpc.Server.prototype, "getAccount").mockResolvedValue({} as never);
  const closeTime = parseUnixSeconds(1_798_000_000);
  vi.spyOn(StellarClient.prototype, "latestLedger").mockResolvedValue({ sequence: 1_000 as never, closeTime });
  vi.spyOn(StellarClient.prototype, "tokenBalance").mockImplementation(async (_token, holder) =>
    parseTokenAmount(holder === MANDATE ? chain.cash : chain.owned));
  vi.spyOn(StellarClient.prototype, "readContract").mockImplementation(async (_id, method, _holder, isLong) => {
    if (method === "unwindable") return chain.lifecycle === "Killed" ? ["Killed"] : null;
    if (method === "get_position") return isLong && scValToNative(isLong) && chain.long ? chain.long : { ...LONG, notional: 0n };
    return {
      owner: OWNER.publicKey(), agent: agent.publicKey(), token: testnet.token, router: testnet.contracts.router,
      mode: 0, lifecycle: [chain.lifecycle], last_heartbeat_ledger: 1_000,
      limits: {
        venues: [["Perp", MARKET]], max_order_notional: 200_000_000n, max_position_notional: 200_000_000n,
        max_leverage_bps: 50_000, expires_at_ledger: 50_000, heartbeat_ledgers: 12, unwind_bounty: 1_000_000n,
      },
    } as any;
  });
  vi.spyOn(StellarClient.prototype, "submitOperation").mockImplementation((_signer, op) => land(op));

  engine = new AgentEngine({ repoRoot, runMode: "live", aiEnv: {} });
  events = [];
  engine.subscribe((ev) => events.push(ev));
  await engine.init();
  await settle();
});

afterEach(async () => {
  await engine.shutdown();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(repoRoot, { recursive: true, force: true });
});

const pnlsSeen = () => new Set(events.flatMap((ev) => (ev.event === "state" ? ev.data.strategies.map(({ pnl }) => pnl) : [])));

it("withdraws all that is free with the demo owner, and no state calls it a loss", async () => {
  const { pnl, withdrawable } = row();
  expect(withdrawable).toBe(169_800_000n);
  events.length = 0;

  expect(await act("withdraw", { amount: "all" })).toMatchObject({ status: 200, body: { status: "submitted" } });
  expect(calls).toEqual([{ fn: "withdraw", args: [169_800_000n] }]);
  expect(row()).toMatchObject({ withdrawable: 0n, pnl, equity: 200_000_000n + pnl - 169_800_000n });
  expect(pnlsSeen()).toEqual(new Set([pnl]));
});

it("prepares a withdrawal for a wallet and books it once the signed transaction lands", async () => {
  let prepared: xdr.Operation;
  vi.spyOn(StellarClient.prototype, "prepareOperationXdr").mockImplementation(async (_source: AccountId, op) => {
    prepared = op;
    return "UNSIGNED";
  });
  vi.spyOn(StellarClient.prototype, "submitSignedXdr").mockImplementation(() => land(prepared));
  await post("/api/owner/connect", { address: OWNER.publicKey() });
  const { pnl } = row();

  const asked = await act("withdraw", { amount: "50000000" });
  expect(asked.body).toMatchObject({ status: "needs-signature", xdr: "UNSIGNED", mandateId: MANDATE });
  expect(row().withdrawable).toBe(169_800_000n);

  events.length = 0;
  const landed = await post("/api/owner/submit", { xdr: "SIGNED", pendingActionId: asked.body.pendingActionId });
  expect(landed.body.tx).toMatchObject({ label: "withdraw 5.00 USDC", status: "SUCCESS" });
  expect(calls).toEqual([{ fn: "withdraw", args: [50_000_000n] }]);
  expect(row().withdrawable).toBe(119_800_000n);
  expect(pnlsSeen()).toEqual(new Set([pnl]));
});

it("unwinds as the Owner with a freshly signed price, and keeps only the trades' result as PnL", async () => {
  await act("kill");
  expect((await act("unwind")).status).toBe(200);

  const [caller, prices] = calls[1]!.args as [string, Record<string, Uint8Array>];
  expect(calls.map(({ fn }) => fn)).toEqual(["kill", "unwind"]);
  expect(caller).toBe(OWNER.publicKey());
  expect(Object.keys(prices)).toEqual([MARKET]);
  expect(prices[MARKET]).toHaveLength(352);
  // 16.99 of cash and 3 of margin came back from the 20 armed.
  expect(row()).toMatchObject({ lifecycle: "Unwound", equity: 0n, position: null, pnl: -100_000n });
});

it("sends the whole set of limits, and tells the contract nothing about the loss brake", async () => {
  await act("set-limits", { changes: { maxPositionNotional: "300000000", maxDailyLoss: "9000000" } });
  expect(calls).toMatchObject([{
    fn: "set_limits",
    args: [{
      venues: [["Perp", MARKET]], max_order_notional: 200_000_000n, max_position_notional: 300_000_000n,
      max_leverage_bps: 50_000, expires_at_ledger: 50_000, heartbeat_ledgers: 12, unwind_bounty: 1_000_000n,
    }],
  }]);
  expect(row().limits.maxDailyLoss).toBe(9_000_000n);
});
