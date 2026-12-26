import { expect, it } from "vitest";
import type { ConsoleState } from "../lib/wire";
import { accountsOf, type Account } from "./account";
import { homeTitle } from "./account-words";
import { elsewhere } from "./where";

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1e7));
const row = (mandateId: string, lifecycle: string, loan: object | null = null) => ({
  mandateId, lifecycle, strategyKind: "hedge", mode: lifecycle === "Active" ? "Normal" : "Stopped", unwindable: null,
  agentRunning: lifecycle === "Active", agentStatus: "running", equity: usdc(20), pnl: 0n, withdrawable: usdc(20), position: null,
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

it("keeps the loan of a closed account within reach until it is repaid", () => {
  const { current, owing } = accounts(row("A", "Unwound", LOAN));
  expect(owing.map(({ id }) => id)).toEqual(["A"]);
  expect(elsewhere("loan", at(current))).toBeNull();
  expect(["change", "add", "attention", "withdraw"].map((route) => elsewhere(route as "change", at(current))))
    .toEqual(["home", "home", "home", "home"]);

  const repaid = accounts(row("A", "Unwound"));
  expect(repaid.owing).toEqual([]);
  expect(elsewhere("loan", at(repaid.current))).toBe("home");
});

it("says on Home that the loan is still open, ahead of any other closed agent", () => {
  const all = accounts(row("A", "Unwound", LOAN), row("B", "Unwound"));
  expect(all.current!.id).toBe("A");
  expect(homeTitle(all)).toEqual(["Your agent is closed.", "Its loan is still open."]);
  expect(accounts(row("A", "Unwound", LOAN), row("C", "Active"))).toMatchObject({ current: { id: "C" }, owing: [{ id: "A" }] });
});

it("sends the rest where they can do something", () => {
  const { current } = accounts(row("C", "Active"));
  expect(elsewhere("home", at(null))).toBe("setup");
  expect(elsewhere("setup", at(null))).toBeNull();
  expect(elsewhere("loan", at(current, { live: false }))).toBe("home");
  expect(elsewhere("withdraw", at(accounts(row("A", "Unwound")).current, { closing: true }))).toBeNull();
});
