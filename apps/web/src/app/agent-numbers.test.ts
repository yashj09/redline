import { createBasisStrategy, decimalToPrice18, defaultTrendConfig, STRATEGIES, type Observation, type StrategyKind } from "@redline/core";
import { describe, expect, it } from "vitest";
import deployment from "../../../../deployments/testnet.json";
import { parsePrice18, type ContractId, type DecisionView, type Side } from "../lib/wire";
import { BASIS, thoughtOf, TREND } from "./agent-numbers";

const MARKET = deployment.contracts.market as never;
const LIMITS = { maxOrderNotional: 200_000_000n, maxPositionNotional: 200_000_000n, maxLeverageBps: 50_000 } as never;

/** What the strategy itself writes down about these prices. */
function decide(kind: StrategyKind, prices: readonly number[], over: Partial<Observation> = {}, side?: Side): DecisionView {
  const strategy = STRATEGIES[kind].create(MARKET);
  let state = strategy.init();
  let said = "";
  let intentKind = "hold";
  let intentSide: Side | undefined;
  prices.forEach((price, i) => {
    const at = decimalToPrice18(price);
    const held = side && { venue: { kind: "perp", market: MARKET }, side, notional: 100_000_000n, margin: 30_000_000n, entryPrice: at, unlocksAt: 0 };
    const out = strategy.decide(state, {
      tick: { price: at, bid: at, ask: at, observedAt: 1_000 + i * 5 }, positions: held ? [held] : [], mode: "Normal", equity: 200_000_000n,
      spot: null, perp: null, ...over,
    } as never, LIMITS);
    state = out.state;
    said = out.rationale;
    intentKind = out.intent.kind;
    intentSide = "side" in out.intent ? out.intent.side : undefined;
  });
  return { id: "d", rationale: said, price: parsePrice18(decimalToPrice18(prices.at(-1)!)), intentKind, intentSide, verdictKind: "allowed" } as unknown as DecisionView;
}
const quiet = (count: number) => Array.from({ length: count }, (_, i) => 0.116 + (i % 2) * 0.00001);

describe("the agent's numbers", () => {
  it("reads both averages and the gap between them, and says what would make it act", () => {
    const flat = thoughtOf(decide("trend", quiet(6)), "trend", null);
    expect(flat.numbers.map(({ name }) => name)).toEqual(["fast avg", "slow avg", "spread"]);
    expect(flat.numbers[0]!.value).toMatch(/^\$0\.1160\d$/);
    expect(flat.numbers[2]).toEqual({ name: "spread", value: "0 bps", note: "buys at +12 bps" });
    expect(flat).toMatchObject({ word: "WAIT", headline: "spread 0 bps" });

    const rising = decide("trend", [0.116, 0.116, 0.1165, 0.117], {}, "long");
    expect(thoughtOf(rising, "trend", "long")).toMatchObject({ word: "HOLD", why: "The price is still rising." });
    expect(thoughtOf(rising, "trend", "long").numbers[2]!.note).toBe("sells at \u22126 bps");
    expect(thoughtOf(decide("trend", [0.116, 0.116, 0.1165, 0.117]), "trend", null).word).toBe("BUY");
  });

  it("names the thresholds the strategies really use", () => {
    const { entryThresholdBps, exitThresholdBps } = defaultTrendConfig(MARKET as ContractId as never);
    expect(TREND).toEqual({ buyAt: entryThresholdBps, sellAt: exitThresholdBps });
    const at = (gap: number, side?: Side) => {
      const spot = decimalToPrice18(0.1);
      return createBasisStrategy({ market: MARKET }).decide(null, {
        tick: { price: decimalToPrice18(0.1 * (1 + gap / 10_000)), observedAt: 5 }, spot: { venue: "sdex", bid: spot, ask: spot, observedAt: 5 }, mode: "Normal",
        positions: side ? [{ venue: { kind: "perp", market: MARKET }, side, unlocksAt: 0 }] : [],
      } as never, LIMITS).intent.kind;
    };
    expect([at(BASIS.tradeAt + 1), at(BASIS.tradeAt - 1)]).toEqual(["open", "hold"]);
    expect([at(BASIS.closeAt - 1, "short"), at(BASIS.closeAt + 1, "short")]).toEqual(["reduce", "hold"]);
  });

  it("counts the breakout's first prices, then compares its moves with the usual ones", () => {
    expect(thoughtOf(decide("breakout", quiet(5)), "breakout", null).numbers).toContainEqual({ name: "prices read", value: "5 of 21" });
    const ready = thoughtOf(decide("breakout", quiet(25)), "breakout", null);
    expect(ready.numbers.map(({ name }) => name)).toEqual(["moves now", "usual", "jump"]);
    expect(ready.numbers[2]).toEqual({ name: "jump", value: "1.0x", note: "trades above 1.4x" });
  });

  it("works out SDEX spot from the gap it wrote down", () => {
    const spot = decimalToPrice18(0.115);
    const seen = decide("basis", [0.1153], { spot: { venue: "sdex", bid: spot, ask: spot, observedAt: 1_000 } } as never);
    const { numbers, word } = thoughtOf(seen, "basis", null);
    expect(numbers).toEqual([
      { name: "perp", value: "$0.11530" }, { name: "SDEX spot", value: "$0.11500" },
      { name: "gap", value: "+26 bps", note: "trades past 40 bps" },
    ]);
    expect(word).toBe("WAIT");
    expect(thoughtOf(decide("basis", [0.1153]), "basis", null).why).toBe("It has no SDEX price to compare with.");
  });

  it("never makes a number up when there is none", () => {
    expect(thoughtOf(decide("carry", [0.116]), "carry", null).numbers[1]).toEqual({ name: "funding", value: "none to read" });
    expect(thoughtOf(decide("hedge", [0.116]), "hedge", null)).toMatchObject({ word: "WAIT", headline: "no loan to protect" });
    const odd = { ...decide("trend", [0.116]), rationale: "something new" };
    expect(thoughtOf(odd, "trend", null).numbers).toEqual([]);
    expect(thoughtOf(odd, "unheard-of", null).numbers).toEqual([{ name: "price", value: "$0.11600" }]);
  });
});
