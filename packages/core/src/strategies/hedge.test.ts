import { describe, expect, it } from "vitest";
import { BLEND_V2_POOL, TESTNET_XLM_SAC } from "../blend.js";
import { InMemoryDecisionSink } from "../decision-log.js";
import {
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parsePrice18,
  parseStrategyId,
  parseTokenAmount,
  parseUnixSeconds,
  type Limits,
  type LoanSnapshot,
  type Mandate,
  type Mode,
  type Observation,
  type PositionView,
  type PriceSource,
  type PriceTick,
  type Venue,
} from "../domain.js";
import { decimalToPrice18 } from "../prices/decimal.js";
import { Runner } from "../runner.js";
import { STRATEGIES } from "./index.js";
import { createHedgeStrategy } from "./hedge.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const TOKEN = parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU");
const ROUTER = parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const OWNER = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
const VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

const SYNTHETIC_LOAN: LoanSnapshot = {
  pool: BLEND_V2_POOL,
  collateral: TESTNET_XLM_SAC,
  collateralAmount: parseTokenAmount(8_000_000_000n), // 800 XLM
  debt: parseTokenAmount(550_000_000n), // 55 USDC
  cFactor: 9_000_000,
  lFactor: 9_500_000,
  observedAt: parseUnixSeconds(1_798_000_000),
  synthetic: true,
};

const LIMITS: Limits = {
  venues: [VENUE, { kind: "lending", pool: BLEND_V2_POOL }],
  maxOrderNotional: parseTokenAmount(500_000_000n), // 50 USDC cap (< 800 * 0.105 = 84 USDC)
  maxPositionNotional: parseTokenAmount(600_000_000n),
  maxLeverageBps: parseBps(50_000),
  expiresAtLedger: parseLedgerSeq(1_000_000),
  heartbeatLedgers: 60,
  unwindBounty: parseTokenAmount(1_000_000n),
  loss: {
    maxDailyLoss: parseTokenAmount(200_000_000n),
    maxDrawdownBps: parseBps(5_000),
  },
};

function makeObs(
  priceStr: string,
  sec: number,
  positions: readonly PositionView[] = [],
  mode: Mode = "Normal",
  loan: LoanSnapshot | null = SYNTHETIC_LOAN,
): Observation {
  const p = decimalToPrice18(priceStr);
  return {
    spot: null,
    perp: null,
    tick: {
      feedId: FEED,
      price: p,
      bid: p,
      ask: p,
      observedAt: parseUnixSeconds(sec),
      source: "replay",
    },
    positions,
    equity: parseTokenAmount(550_000_000n),
    mode,
    loan,
  };
}

describe("hedge (Loan Protection) strategy", () => {
  it("opens short sized to collateral * price clamped to caps, respects release hysteresis, and keeps hedge in ReduceOnly", () => {
    const strat = createHedgeStrategy({ market: MARKET });
    let state = strat.init();

    // At $0.12: health = 1.492 >= 1.35 trigger -> hold
    const r1 = strat.decide(state, makeObs("0.1200", 1_000), LIMITS);
    state = r1.state;
    expect(r1.intent.kind).toBe("hold");

    // Crash to $0.105: health = 800 * 0.105 * 0.9 * 0.95 / 55 = 1.305 < 1.35 -> open short!
    // Target notional = 800 * 0.105 = 84 USDC, clamped to maxOrderNotional = 50 USDC!
    const r2 = strat.decide(state, makeObs("0.1050", 1_010), LIMITS);
    state = r2.state;
    expect(r2.intent.kind).toBe("open");
    if (r2.intent.kind === "open") {
      expect(r2.intent.side).toBe("short");
      expect(r2.intent.notional).toBe(parseTokenAmount(500_000_000n)); // clamped to 50 USDC
      // Leverage <= 5x
      expect(r2.intent.notional * 10_000n <= r2.intent.margin * BigInt(LIMITS.maxLeverageBps)).toBe(true);
    }

    // With open short hedge, at $0.115: health = 1.430 (between trigger 1.35 and release 1.50) -> hold (hysteresis!)
    const shortPos: PositionView = {
      venue: VENUE,
      side: "short",
      notional: parseTokenAmount(500_000_000n),
      margin: parseTokenAmount(150_000_000n),
      entryPrice: decimalToPrice18("0.1050"),
      unlocksAt: parseUnixSeconds(1_040),
    };
    const r3 = strat.decide(state, makeObs("0.1150", 1_050, [shortPos]), LIMITS);
    state = r3.state;
    expect(r3.intent.kind).toBe("hold");

    // In ReduceOnly: MUST keep the short hedge because closing adds exposure!
    const r4 = strat.decide(state, makeObs("0.1150", 1_060, [shortPos], "ReduceOnly"), LIMITS);
    state = r4.state;
    expect(r4.intent.kind).toBe("hold");
    expect(r4.rationale).toContain("ReduceOnly");

    // Recovery to $0.125: health = 1.554 >= 1.50 release -> close short!
    const r5 = strat.decide(state, makeObs("0.1250", 1_070, [shortPos]), LIMITS);
    state = r5.state;
    expect(r5.intent).toEqual({
      kind: "reduce",
      market: MARKET,
      side: "short",
      notional: "all",
    });

    // No loan while short is open -> close short!
    const r6 = strat.decide(state, makeObs("0.1100", 1_080, [shortPos], "Normal", null), LIMITS);
    expect(r6.intent).toEqual({
      kind: "reduce",
      market: MARKET,
      side: "short",
      notional: "all",
    });
  });

  it("sizes to exact collateral * price when below caps", () => {
    const strat = STRATEGIES.hedge.create(MARKET);
    const highCapLimits: Limits = {
      ...LIMITS,
      maxOrderNotional: parseTokenAmount(2_000_000_000n),
      maxPositionNotional: parseTokenAmount(2_000_000_000n),
    };
    const res = strat.decide(strat.init(), makeObs("0.1000", 1_000), highCapLimits);
    expect(res.intent.kind).toBe("open");
    if (res.intent.kind === "open") {
      // 800 XLM * $0.10 = 80.00 USDC exact
      expect(res.intent.notional).toBe(parseTokenAmount(800_000_000n));
    }
  });

  it("adds capped orders until the collateral is covered, then holds", () => {
    const strat = createHedgeStrategy({ market: MARKET });
    const limits: Limits = { ...LIMITS, maxPositionNotional: parseTokenAmount(1_000_000_000n) };
    const short = (usdc: bigint): PositionView => ({
      venue: VENUE,
      side: "short",
      notional: parseTokenAmount(usdc * 10_000_000n),
      margin: parseTokenAmount(150_000_000n),
      entryPrice: decimalToPrice18("0.1000"),
      unlocksAt: parseUnixSeconds(5_000),
    });
    const at = (position: PositionView) =>
      strat.decide(strat.init(), makeObs("0.1000", 1_000, [position]), limits).intent;

    expect(at(short(50n))).toMatchObject({ kind: "open", side: "short", notional: 300_000_000n });
    expect(at(short(78n)).kind).toBe("hold");
    expect(at(short(80n)).kind).toBe("hold");
  });

  it("runs a deterministic replay with a labelled synthetic loan, opening on dip and closing on recovery", async () => {
    const path = [
      "0.1200", // 1.492 hold
      "0.1120", // 1.393 hold
      "0.1050", // 1.306 < 1.35 -> open short
      "0.1020", // 1.269 -> add up to the 60 USDC position cap
      "0.1150", // 1.430 hold short (hysteresis)
      "0.1250", // 1.555 >= 1.50 -> close short
      "0.1260", // 1.567 hold
    ];
    const ticks: PriceTick[] = path.map((p, i) => {
      const px = parsePrice18(decimalToPrice18(p));
      return {
        feedId: FEED,
        price: px,
        bid: px,
        ask: px,
        observedAt: parseUnixSeconds(1_798_000_000 + i * 60),
        source: "replay",
      };
    });

    const replaySource: PriceSource & { ticksFor: () => readonly PriceTick[] } = {
      kind: "replay",
      latest: () => ticks[0],
      subscribe: () => () => {},
      ticksFor: () => ticks,
    };

    const mandate: Mandate = {
      id: MANDATE_ID,
      owner: OWNER,
      agent: OWNER,
      token: TOKEN,
      router: ROUTER,
      strategy: parseStrategyId("loan-protection"),
      mode: "Normal",
      lifecycle: "Active",
      lastHeartbeatLedger: parseLedgerSeq(100),
      limits: {
        ...LIMITS,
        venues: [VENUE], // keep lending out of venues so idle policy doesn't interfere with replay sequence
      },
    };

    async function runReplay() {
      const sink = new InMemoryDecisionSink();
      const runner = new Runner({
        runMode: "replay",
        mandate,
        venue: VENUE,
        strategy: STRATEGIES.hedge.create(MARKET),
        priceSource: replaySource,
        contextSource: { latest: async () => ({ spot: null, perp: null }) },
        initialSimulatedBalance: parseTokenAmount(550_000_000n),
        initialSimulatedLoan: SYNTHETIC_LOAN,
        decisionSink: sink,
      });
      const summary = await runner.run();
      return { summary, decisions: sink.records };
    }

    const r1 = await runReplay();
    const r2 = await runReplay();
    expect(r1).toEqual(r2);
    expect(r1.summary.opens).toBe(2);
    expect(r1.summary.closes).toBe(1);
    expect(r1.summary.roundTripComplete).toBe(true);
    expect(r1.decisions[0]?.observation.loan?.synthetic).toBe(true);
    expect(r1.decisions.map((d) => d.intent.kind)).toEqual([
      "hold",
      "hold",
      "open",
      "open",
      "hold",
      "reduce",
      "hold",
    ]);
  });
});
