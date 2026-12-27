import { expect, it } from "vitest";
import type { ConsoleState } from "../lib/wire";
import { accountsOf, type Account } from "./account";
import { whyNot, type OwnerAction } from "./where";

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1e7));
const row = (mandateId: string, lifecycle: string, loan: object | null = null) => ({
  mandateId, lifecycle, strategyKind: "hedge", mode: lifecycle === "Active" ? "Normal" : "Stopped", unwindable: null,
  agentRunning: lifecycle === "Active", agentStatus: "running", equity: usdc(20), pnl: 0n, totalPnl: 0n, totalIsWhole: true, withdrawable: usdc(20), position: null,
  limits: {
    maxOrderNotional: usdc(20), maxPositionNotional: usdc(20), maxDailyLoss: usdc(1), maxDrawdownBps: 500, unwindBounty: usdc(0.1),
    heartbeatLedgers: 12, expiresAtLedger: 90_000,
  },
  usage: { inMarket: 0n, dailyLoss: 0n, drawdownBps: 0 },
  heartbeat: { lastLedger: 10, currentLedger: 11, sending: true },
  lending: { enabled: true, loan, idleSupplies: [], totalIdleSupplied: 0n },
});
const LOAN = { debt: usdc(25), collateralAmount: 8_000_000_000n, collateralDeltaUsdc: usdc(96) };
const accounts = (...rows: ReturnType<typeof row>[]) => accountsOf({ strategies: rows } as unknown as ConsoleState, null);
const at = (current: Account | null, over: { live?: boolean; closing?: boolean } = {}) => ({ current, live: true, closing: false, ...over });

const open = (current: Account | null, over: { live?: boolean; closing?: boolean } = {}) =>
  (["withdraw", "limit", "add", "stop", "rules", "loan"] as OwnerAction[]).filter((action) => whyNot(action, at(current, over)) === null);

it("keeps the loan of a closed account within reach until it is repaid, and nothing else", () => {
  const { current, owing } = accounts(row("A", "Unwound", LOAN));
  expect(owing.map(({ id }) => id)).toEqual(["A"]);
  expect(open(current)).toEqual(["loan"]);
  const repaid = accounts(row("A", "Unwound"));
  expect(repaid.owing).toEqual([]);
  expect(open(repaid.current)).toEqual([]);
});

it("says that the loan is still open, ahead of any other closed agent", () => {
  const all = accounts(row("A", "Unwound", LOAN), row("B", "Unwound"));
  expect(all.current!.id).toBe("A");
  expect(accounts(row("A", "Unwound", LOAN), row("C", "Active"))).toMatchObject({ current: { id: "C" }, owing: [{ id: "A" }] });
});

it("offers an open agent everything, but a loan only with real pools", () => {
  const { current } = accounts(row("C", "Active"));
  expect(open(current)).toEqual(["withdraw", "limit", "add", "stop", "rules", "loan"]);
  expect(open(current, { live: false })).toEqual(["withdraw", "limit", "add", "stop", "rules"]);
  expect(open(null)).toEqual([]);
});

it("leaves an account that is closing only its last step", () => {
  const { current } = accounts(row("C", "Killed"));
  expect(open(current, { live: false })).toEqual(["withdraw"]);
  expect(whyNot("add", at(current))).toMatch(/closing/);
});

it("keeps the withdrawal open while the money leaves", () => {
  expect(open(accounts(row("A", "Unwound")).current, { closing: true })).toEqual(["withdraw"]);
});
