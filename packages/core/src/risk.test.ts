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
} from "./domain.js";
import { decimalToPrice18 } from "./prices/decimal.js";
import {
  adjustRiskStateForCashFlow,
  deserializeRiskState,
  evaluateRisk,
  hasExecFeeReserveForOpen,
  requiredExecFeeReserve,
  serializeRiskState,
} from "./risk.js";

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
    maxDailyLoss: parseTokenAmount(30_000_000n), // 3 USDC
    maxDrawdownBps: parseBps(1_000), // 10%
  },
};

function makeObs(opts: {
  equity: bigint;
  mode: Mode;
  observedAt: number;
  positions?: readonly PositionView[];
}): Observation {
  return {
    spot: null,
    perp: null,
    tick: {
      feedId: FEED,
      price: decimalToPrice18("0.1200"),
      bid: decimalToPrice18("0.1199"),
      ask: decimalToPrice18("0.1201"),
      observedAt: parseUnixSeconds(opts.observedAt),
      source: "live",
    },
    positions: opts.positions ?? [],
    equity: parseTokenAmount(opts.equity),
    mode: opts.mode,
  };
}

const SAMPLE_POS: PositionView = {
  venue: VENUE,
  side: "long",
  notional: parseTokenAmount(100_000_000n),
  margin: parseTokenAmount(30_000_000n),
  entryPrice: decimalToPrice18("0.1200"),
  unlocksAt: parseUnixSeconds(1000),
};

describe("risk engine rule table", () => {
  it("tracks HWM, trips ReduceOnly on drawdown > cap, then Stopped once flat, and never loosens", () => {
    const t0 = 1_797_700_000;
    // Start at 20 USDC, then rise to 25 USDC (new HWM)
    const r0 = evaluateRisk(null, makeObs({ equity: 200_000_000n, mode: "Normal", observedAt: t0 }), LIMITS);
    expect(r0.intent).toBeNull();
    expect(r0.state.highWaterMark).toBe(200_000_000n);

    const r1 = evaluateRisk(
      r0.state,
      makeObs({ equity: 250_000_000n, mode: "Normal", observedAt: t0 + 10, positions: [SAMPLE_POS] }),
      LIMITS,
    );
    expect(r1.state.highWaterMark).toBe(250_000_000n);
    expect(r1.intent).toBeNull();

    // Drop to 22 USDC from 25 USDC HWM => 12% (1200 bps > 1000 bps cap) while holding position
    const r2 = evaluateRisk(
      r1.state,
      makeObs({ equity: 220_000_000n, mode: "Normal", observedAt: t0 + 20, positions: [SAMPLE_POS] }),
      LIMITS,
    );
    expect(r2.drawdownBps).toBe(1200);
    expect(r2.intent).toEqual({ kind: "set-mode", to: "ReduceOnly" });
    expect(r2.state.lossTripped).toBe(true);

    // Still in ReduceOnly and still holding position -> no further tightening, never loosens even if equity recovers
    const r3 = evaluateRisk(
      r2.state,
      makeObs({ equity: 245_000_000n, mode: "ReduceOnly", observedAt: t0 + 30, positions: [SAMPLE_POS] }),
      LIMITS,
    );
    expect(r3.intent).toBeNull();

    // Once flat while ReduceOnly after a loss trip -> tightens to Stopped
    const r4 = evaluateRisk(
      r3.state,
      makeObs({ equity: 245_000_000n, mode: "ReduceOnly", observedAt: t0 + 40, positions: [] }),
      LIMITS,
    );
    expect(r4.intent).toEqual({ kind: "set-mode", to: "Stopped" });

    const r5 = evaluateRisk(
      r4.state,
      makeObs({ equity: 260_000_000n, mode: "Stopped", observedAt: t0 + 50, positions: [] }),
      LIMITS,
    );
    expect(r5.intent).toBeNull();
  });

  it("trips ReduceOnly on daily loss > cap and resets daily baseline at UTC midnight", () => {
    const day1 = 86_400 * 20_000 + 3600;
    const r0 = evaluateRisk(null, makeObs({ equity: 500_000_000n, mode: "Normal", observedAt: day1 }), LIMITS);
    // Drop 3.5 USDC (7% drawdown < 10% cap, but daily loss 3.5 > 3.0 USDC cap)
    const r1 = evaluateRisk(
      r0.state,
      makeObs({ equity: 465_000_000n, mode: "Normal", observedAt: day1 + 60, positions: [SAMPLE_POS] }),
      LIMITS,
    );
    expect(r1.intent).toEqual({ kind: "set-mode", to: "ReduceOnly" });
    expect(r1.hits.some((h) => h.rule === "daily-loss")).toBe(true);

    // Next UTC day resets dayStartEquity; if owner re-armed to Normal, same equity no longer trips daily loss
    const day2 = 86_400 * 20_001 + 60;
    const r2 = evaluateRisk(
      r1.state,
      makeObs({ equity: 465_000_000n, mode: "Normal", observedAt: day2, positions: [SAMPLE_POS] }),
      LIMITS,
    );
    expect(r2.state.dayStartUtcDay).toBe(20_001);
    expect(r2.state.dayStartEquity).toBe(465_000_000n);
    expect(r2.dailyLoss).toBe(0n);
    expect(r2.intent).toBeNull();
  });

  it("trips Paused when feed is stale for > 60s and picks strictest firing rule", () => {
    const t0 = 1_797_700_000;
    const r0 = evaluateRisk(null, makeObs({ equity: 200_000_000n, mode: "Normal", observedAt: t0 }), LIMITS);

    // Exactly 60s old -> not stale yet
    const r60 = evaluateRisk(
      r0.state,
      makeObs({ equity: 200_000_000n, mode: "Normal", observedAt: t0 }),
      LIMITS,
      parseUnixSeconds(t0 + 60),
    );
    expect(r60.intent).toBeNull();

    // 61s old -> Paused (stricter than ReduceOnly even if drawdown also fires)
    const r61 = evaluateRisk(
      r0.state,
      makeObs({ equity: 150_000_000n, mode: "Normal", observedAt: t0, positions: [SAMPLE_POS] }),
      LIMITS,
      parseUnixSeconds(t0 + 61),
    );
    expect(r61.requiredMode).toBe("Paused");
    expect(r61.intent).toEqual({ kind: "set-mode", to: "Paused" });
  });

  it("enforces exec-fee reserve of 0.01 USDC per open side plus one more order", () => {
    // 1 open side -> reserve = 2 * 0.01 = 0.02 USDC (200_000 stroops)
    expect(requiredExecFeeReserve(1)).toBe(200_000n);
    // Idle 3.03 USDC, margin 3.00 USDC, open fee 0.01 USDC -> remaining 0.02 USDC >= 0.02 USDC
    expect(
      hasExecFeeReserveForOpen(parseTokenAmount(30_300_000n), parseTokenAmount(30_000_000n), 1),
    ).toBe(true);
    // Idle 3.02 USDC -> remaining 0.01 USDC < 0.02 USDC -> false
    expect(
      hasExecFeeReserveForOpen(parseTokenAmount(30_200_000n), parseTokenAmount(30_000_000n), 1),
    ).toBe(false);
  });

  it("round-trips serialized RiskState with bigint decimal strings", () => {
    const t0 = parseUnixSeconds(1_797_700_000);
    const r0 = evaluateRisk(null, makeObs({ equity: 200_000_000n, mode: "Normal", observedAt: t0 }), LIMITS);
    const json = serializeRiskState(r0.state);
    expect(json).toContain('"200000000"');
    expect(deserializeRiskState(json)).toEqual(r0.state);
  });

  it("shifts HWM and day-start baselines on owner deposits and withdrawals so cash flows do not read as PnL", () => {
    const t0 = 1_797_700_000;
    const r0 = evaluateRisk(null, makeObs({ equity: 200_000_000n, mode: "Normal", observedAt: t0 }), LIMITS);

    const afterDeposit = adjustRiskStateForCashFlow(
      r0.state, parseTokenAmount(200_000_000n), parseTokenAmount(100_000_000n),
    );
    expect(afterDeposit.highWaterMark).toBe(300_000_000n);
    expect(afterDeposit.dayStartEquity).toBe(300_000_000n);

    const r1 = evaluateRisk(
      afterDeposit,
      makeObs({ equity: 300_000_000n, mode: "Normal", observedAt: t0 + 10 }),
      LIMITS,
    );
    expect(r1.drawdownBps).toBe(0);
    expect(r1.dailyLoss).toBe(0n);
    expect(r1.intent).toBeNull();

    const afterWithdraw = adjustRiskStateForCashFlow(
      r1.state, parseTokenAmount(300_000_000n), parseTokenAmount(-150_000_000n),
    );
    expect(afterWithdraw.highWaterMark).toBe(150_000_000n);
    expect(afterWithdraw.dayStartEquity).toBe(150_000_000n);

    const r2 = evaluateRisk(
      afterWithdraw,
      makeObs({ equity: 150_000_000n, mode: "Normal", observedAt: t0 + 20 }),
      LIMITS,
    );
    expect(r2.drawdownBps).toBe(0);
    expect(r2.dailyLoss).toBe(0n);
    expect(r2.intent).toBeNull();
  });

  it.each([-150_000_000n, -189_999_999n, -190_000_000n, 1_000_000_000n])(
    "keeps a 5%% drawdown and a 1 USDC loss as they were when the Owner moves %s",
    (moved) => {
      const at = 1_797_700_000;
      const { state } = evaluateRisk(null, makeObs({ equity: 200_000_000n, mode: "Normal", observedAt: at }), LIMITS);
      const equity = parseTokenAmount(190_000_000n);

      const after = evaluateRisk(
        adjustRiskStateForCashFlow(state, equity, parseTokenAmount(moved)),
        makeObs({ equity: equity + moved, mode: "Normal", observedAt: at }),
        LIMITS,
      );
      expect(after.dailyLoss).toBe(10_000_000n);
      expect(after.drawdownBps).toBeLessThanOrEqual(500);
      if (equity + moved > 1_000_000n) expect(after.drawdownBps).toBeGreaterThanOrEqual(499);
      expect(after.intent).toBeNull();
    },
  );
});
