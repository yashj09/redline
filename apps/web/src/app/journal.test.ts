import { describe, expect, it } from "vitest";
import { parsePrice18, parseTokenAmount, type DecisionView, type TxRecord } from "../lib/wire";
import { append } from "./agent-log";
import { EMPTY_LOG } from "./log";
import type { Answered } from "./ask";
import { historyOf } from "./history";
import { journalOf, totalsOf } from "./journal";

const NOON = Date.UTC(2026, 11, 24, 12) / 1000;
const usdc = (dollars: number) => parseTokenAmount(BigInt(Math.round(dollars * 1e7)));
const price = (value: number) => parsePrice18(BigInt(Math.round(value * 1e8)) * 10_000_000_000n);

const trade = (id: string, intentKind: "open" | "reduce", at: number, at18: number): DecisionView =>
  ({
    id, at, price: price(at18), intentKind, intentSide: "long", rationale: intentKind === "open" ? "open long on uptrend" : "close long on reversal",
    verdictKind: "allowed", verdictDetail: "allowed", outcomeKind: "simulated", fill: { side: "long", notional: usdc(10), price: price(at18) },
  }) as DecisionView;
const forced = {
  id: "f", at: NOON + 200, price: price(0.118), intentKind: "open", intentSide: "long", asked: usdc(50), rationale: "", verdictKind: "blocked",
  verdictDetail: "chain: Contract error #7 OrderTooLarge", outcomeKind: "skipped",
} as unknown as DecisionView;
const tx = (label: string, at: number) => ({ at, label, hash: `h-${at}`, status: "SUCCESS", explorerUrl: null }) as unknown as TxRecord;
const asked: Answered[] = [
  { id: 1, at: NOON + 250, amount: 50, limit: 20, answer: { kind: "refused", ledger: 7, elapsedMs: 600 } },
  { id: 2, at: NOON + 260, amount: 20, limit: 20, answer: { kind: "within-limits", ledger: 8, elapsedMs: 600 } },
  { id: 3, at: NOON + 270, amount: 50, limit: 20, answer: { kind: "unavailable", reason: "Could not reach Stellar testnet" } },
];
const acts = [trade("a", "open", NOON, 0.1163), trade("b", "reduce", NOON + 60, 0.118), forced, trade("c", "open", NOON + 300, 0.117)];
const log = { ...acts.reduce(append, EMPTY_LOG), idle: [{ from: NOON, to: NOON + 50, times: 9 }] };
const days = historyOf(log, [tx("owner set_limits", NOON + 100)], NOON + 400);
const rows = journalOf(days, asked);

describe("the journal", () => {
  it("lists everything newest first, each with its own numbers", () => {
    expect(rows.map(({ tag, size, result, open }) => [tag, size, result === null ? null : Math.round(result * 100), open])).toEqual([
      ["TRADE", "$10.00", null, true],
      ["NO ANSWER", "$50.00", null, false],
      ["ALLOWED", "$20.00", null, false],
      ["REFUSED", "$50.00", null, false],
      ["REFUSED", "$50.00", null, false],
      ["YOU", "", null, false],
      ["TRADE", "$10.00", 15, false],
    ]);
    expect(rows.at(-1)).toMatchObject({ what: "Long XLM-PERP. The price turned around.", price: "$0.11630 \u2192 $0.11800" });
  });

  it("keeps the visitor's question to testnet apart from the agent's own refusal", () => {
    const [question, own] = rows.filter(({ refused }) => refused);
    expect(question!.what).toBe("You asked the testnet contract. It is over its $20.00 limit.");
    expect(own!.what).toBe("It asked to buy $50 of XLM, over your limit.");
  });

  it("adds up only what really ended, and never calls silence a refusal", () => {
    const totals = totalsOf(log, days, asked, false);
    expect(totals).toMatchObject({ trades: 1, won: 1, refused: 2, looked: 9 });
    expect(totals.made).toBeCloseTo(0.146, 2);
  });

  it("claims no sum once closing the account sold a trade for a price nobody recorded", () => {
    expect(totalsOf(log, days, [], true)).toMatchObject({ trades: 2, won: 1, made: null });
  });

  it("says a passer-by closed it, not the owner", () => {
    const closed = journalOf(historyOf(EMPTY_LOG, [tx("unwind (stranger)", NOON)], NOON), []);
    expect(closed.map(({ tag }) => tag)).toEqual(["OTHER"]);
  });
});
