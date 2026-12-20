import { describe, expect, it } from "vitest";
import {
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseTokenAmount,
  parseUnixSeconds,
  type Limits,
  type Mode,
  type Observation,
  type PositionView,
  type Venue,
} from "../domain.js";
import { decimalToPrice18 } from "../prices/decimal.js";
import { createTrendStrategy } from "./trend.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

const LIMITS: Limits = {
  venues: [VENUE],
  maxOrderNotional: parseTokenAmount(200_000_000n),
  maxPositionNotional: parseTokenAmount(400_000_000n),
  maxLeverageBps: parseBps(50_000),
  expiresAtLedger: parseLedgerSeq(50_000),
  heartbeatLedgers: 60,
  unwindBounty: parseTokenAmount(1_000_000n),
  loss: {
    maxDailyLoss: parseTokenAmount(50_000_000n),
    maxDrawdownBps: parseBps(1_000),
  },
};

function obs(priceStr: string, sec: number, positions: readonly PositionView[] = [], mode: Mode = "Normal"): Observation {
  const price = decimalToPrice18(priceStr);
  return {
    tick: {
      feedId: FEED,
      price,
      bid: price,
      ask: price,
      observedAt: parseUnixSeconds(sec),
      source: "replay",
    },
    positions,
    equity: parseTokenAmount(200_000_000n),
    mode,
  };
}

describe("trend-follower strategy", () => {
  it("opens on bullish EMA crossover, respects notional lock, and closes on reversal", () => {
    const strat = createTrendStrategy({ market: MARKET });
    let state = strat.init();

    // Warmup flat ticks
    for (let i = 0; i < 3; i++) {
      const res = strat.decide(state, obs("0.1000", 1000 + i * 5), LIMITS);
      state = res.state;
      expect(res.intent.kind).toBe("hold");
    }

    // Uptrend ticks -> opens long
    const upPrices = ["0.1010", "0.1025", "0.1040"];
    let openedAt = 0;
    let openedIntent = null as ReturnType<typeof strat.decide>["intent"] | null;
    for (let i = 0; i < upPrices.length; i++) {
      const sec = 1015 + i * 5;
      const res = strat.decide(state, obs(upPrices[i]!, sec), LIMITS);
      state = res.state;
      if (res.intent.kind === "open") {
        openedAt = sec;
        openedIntent = res.intent;
        expect(res.rationale).toContain("uptrend");
        break;
      }
    }
    expect(openedIntent).toEqual({
      kind: "open",
      market: MARKET,
      side: "long",
      notional: parseTokenAmount(100_000_000n),
      margin: parseTokenAmount(30_000_000n),
    });

    const lockedPos: PositionView = {
      venue: VENUE,
      side: "long",
      notional: parseTokenAmount(100_000_000n),
      margin: parseTokenAmount(30_000_000n),
      entryPrice: decimalToPrice18("0.1025"),
      unlocksAt: parseUnixSeconds(openedAt + 30),
    };

    // Immediate sharp reversal while still locked -> holds with locked rationale
    const rev1 = strat.decide(state, obs("0.0950", openedAt + 5, [lockedPos]), LIMITS);
    state = rev1.state;
    const rev2 = strat.decide(state, obs("0.0940", openedAt + 10, [lockedPos]), LIMITS);
    state = rev2.state;
    expect(rev2.intent).toEqual({ kind: "hold" });
    expect(rev2.rationale).toContain(`position locked until ${lockedPos.unlocksAt}`);

    // After unlock -> emits full reduce
    const revUnlocked = strat.decide(state, obs("0.0935", openedAt + 35, [lockedPos]), LIMITS);
    expect(revUnlocked.intent).toEqual({
      kind: "reduce",
      market: MARKET,
      side: "long",
      notional: "all",
    });
    expect(revUnlocked.rationale).toContain("reversal");
  });
});
