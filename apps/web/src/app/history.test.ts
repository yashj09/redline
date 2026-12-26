import { describe, expect, it } from "vitest";
import { parsePrice18, parseTokenAmount, type DecisionView, type TxRecord } from "../lib/wire";
import { append, EMPTY_LOG, logOf, stoppedItself } from "./agent-log";
import { historyOf } from "./history";

const NOON = Date.UTC(2026, 11, 24, 12) / 1000;
const usdc = (dollars: number) => parseTokenAmount(BigInt(Math.round(dollars * 1e7)));
const at18 = (price: number) => parsePrice18(BigInt(Math.round(price * 1e8)) * 10_000_000_000n);

let id = 0;
const decide = (at: number, over: Partial<DecisionView>): DecisionView =>
  ({
    id: `d-${(id += 1)}`, at, price: at18(0.1163), intentKind: "hold", rationale: "", verdictKind: "allowed",
    verdictDetail: "allowed", outcomeKind: "simulated", ...over,
  }) as DecisionView;
const trade = (intentKind: "open" | "reduce", at: number, price: number, dollars = 10) =>
  decide(at, {
    intentKind, intentSide: "long", rationale: intentKind === "open" ? "open long on uptrend" : "close long on reversal",
    fill: { side: "long", notional: usdc(dollars), price: at18(price) },
  });
const tooBig = (at: number) =>
  decide(at, {
    intentKind: "open", intentSide: "long", asked: usdc(50), verdictKind: "blocked",
    verdictDetail: "chain: Contract error #7 OrderTooLarge", outcomeKind: "skipped",
  });
const ownerTx = (label: string, at: number): TxRecord =>
  ({ at, label, hash: `h-${at}-${label}`, status: "SUCCESS", explorerUrl: null }) as unknown as TxRecord;
const lines = (entries: readonly { title: string; detail: string }[]) => entries.map(({ title, detail }) => `${title} ${detail}`.trim());

describe("a day in plain words", () => {
  it("tells a buy and its sale as one trade, and collapses the times nothing happened", () => {
    const log = [
      decide(NOON, {}), decide(NOON + 5, {}), trade("open", NOON + 10, 0.1163), decide(NOON + 15, {}),
      trade("reduce", NOON + 60, 0.118), decide(NOON + 65, {}), trade("open", NOON + 90, 0.117),
    ].reduce(append, EMPTY_LOG);
    const [day] = historyOf(log, [], NOON + 100);

    expect(lines(day!.entries)).toEqual([
      "Bought $10 of XLM at $0.11700. The price was rising.",
      "Bought $10 of XLM at $0.11630, sold at $0.11800. Made $0.15. The price turned around.",
    ]);
    expect(day!.idle).toEqual({ holding: 1, flat: 3 });
    expect(day!.trades.map(({ from, to }) => [from - NOON, to && to - NOON])).toEqual([[10, 60], [90, null]]);
  });

  it("keeps a refusal apart from the trades, and tells ten in a row once", () => {
    const acts = [trade("open", NOON, 0.1163), ...Array.from({ length: 10 }, (_, i) => tooBig(NOON + 10 + i * 5))];
    const [day] = historyOf({ acts, idle: [] }, [], NOON + 100);
    expect(day!.entries.map(({ kind, decisions }) => [kind, decisions.length])).toEqual([["refused", 10], ["trade", 1]]);
    expect(day!.entries[0]!.detail).toBe("It asked to buy $50 of XLM, over your limit.");
    expect(day!.refused).toHaveLength(10);
  });

  it("does not call a money shortage or a network error a refusal", () => {
    const short = decide(NOON, {
      intentKind: "open", intentSide: "long", asked: usdc(10), verdictKind: "blocked",
      verdictDetail: "limit: insufficient available balance 1 for margin 2",
    });
    const [day] = historyOf({ acts: [short], idle: [] }, [], NOON + 9);
    expect(day!.entries[0]).toMatchObject({ kind: "held-back", detail: "There was not enough free money behind the trade." });
    expect(day!.refused).toEqual([]);
  });

  it("stays one line per trade with 60 trades in a day, and splits days", () => {
    const acts = Array.from({ length: 60 }, (_, i) => [
      trade("open", NOON + i * 300, 0.1163), trade("reduce", NOON + i * 300 + 120, i % 3 ? 0.1165 : 0.116),
    ]).flat();
    const yesterday = trade("open", NOON - 90_000, 0.115);
    const closed = trade("reduce", NOON - 89_000, 0.116);
    const days = historyOf({ acts: [yesterday, closed, ...acts], idle: [] }, [], NOON + 20_000);
    const trades = days.flatMap(({ trades: all }) => all);
    expect(trades).toHaveLength(61);
    expect(days.flatMap(({ entries }) => entries)).toHaveLength(61);
    expect(days.at(-1)).toMatchObject({ made: expect.closeTo(0.087, 3) });
    expect(new Set(days.map(({ key }) => key)).size).toBe(days.length);
  });

  it("tells the owner's transactions as acts, not as steps", () => {
    const txs = [
      ownerTx("[paper] owner unwind()", 9), ownerTx("[paper] owner kill()", 8), ownerTx("heartbeat", 7),
      ownerTx("[paper] withdraw 5.00 USDC", 6), ownerTx("[paper] force_open (unchecked)", 5),
      ownerTx("[paper] owner set_mode(Normal)", 3), ownerTx("[paper] deposit 20.00 USDC", 2), ownerTx("[paper] deploy Mandate", 1),
    ].map((tx): TxRecord => ({ ...tx, at: (NOON + tx.at) as TxRecord["at"] }));
    const [day] = historyOf(EMPTY_LOG, txs, NOON + 10);
    expect(lines(day!.entries)).toEqual([
      "You took everything out. The account is closed.",
      "You took out $5.00. It went to your wallet.",
      "You let it trade. $20.00 in the account.",
    ]);
  });
});

describe("closing the account with a trade open", () => {
  const log = [trade("open", NOON, 0.1163)].reduce(append, EMPTY_LOG);
  const closedBy = (label: string, over: Partial<TxRecord> = {}) =>
    historyOf(log, [{ ...ownerTx(label, NOON + 60), ...over }], NOON + 500)[0]!;

  it.each(["[paper] owner unwind()", "owner unwind()", "unwind (stranger)"])("ends the trade there, for %s", (label) => {
    const day = closedBy(label);
    expect(day.entries[1]!.title).toBe("Bought $10 of XLM at $0.11630, sold when the account closed.");
    expect(day.trades[0]).toMatchObject({ to: NOON + 60, exit: null, made: null });
  });

  it("claims no price and no result, because the log has neither", () => {
    const day = closedBy("owner unwind()");
    expect(day.entries[1]!.detail).not.toMatch(/\$|Made|Lost|even/);
    expect(day.made).toBeNull();
  });

  it("leaves the trade open when closing failed", () => {
    expect(closedBy("owner unwind()", { status: "FAILED" }).trades[0]!.to).toBeNull();
  });
});

describe("the agent's log", () => {
  it("joins the two lists it is loaded from, in order and without repeats", () => {
    const stop = decide(NOON + 5, { intentKind: "set-mode", intentTo: "Stopped" });
    const sale = trade("reduce", NOON + 5, 0.11);
    const holds = [decide(NOON + 10, {}), decide(NOON, {})];
    const log = logOf([sale, stop], [holds[0]!, sale, stop, holds[1]!]);
    expect(log.acts.map((act) => act.id)).toEqual([stop.id, sale.id]);
    expect(log.idle.map(({ times }) => times)).toEqual([1, 1]);
    expect(append(log, sale)).toBe(log);
  });

  it("knows whether the agent or its owner stopped it last", () => {
    const log = append(EMPTY_LOG, decide(NOON, { intentKind: "set-mode", intentTo: "Stopped" }));
    expect([stoppedItself(log, NOON - 1), stoppedItself(log, NOON + 1), stoppedItself(EMPTY_LOG, 0)]).toEqual([true, false, false]);
  });
});
