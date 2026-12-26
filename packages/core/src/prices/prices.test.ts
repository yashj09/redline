import { describe, expect, it, vi } from "vitest";
import {
  parseBps,
  parseFeedId,
  parseLedgerSeq,
  parseTokenAmount,
  parseUnixSeconds,
  type Limits,
  type PriceTick,
} from "../domain.js";
import { Clock } from "../clock.js";
import { evaluateRisk } from "../risk.js";
import {
  createPriceSource,
  decimalToPrice18,
  fetchLiveXlmPrice,
  getScenario,
  LivePriceSource,
  loadCandleFixture,
  parseCoinbaseSpot,
  parseHorizonOrderBook,
  price18ToDecimal,
  ReplayPriceSource,
  ScenarioPriceSource,
  SwitchablePriceSource,
} from "./index.js";

const XLM_FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");

function replayLimits(): Limits {
  return {
    venues: [],
    maxOrderNotional: parseTokenAmount(200_000_000n),
    maxPositionNotional: parseTokenAmount(400_000_000n),
    maxLeverageBps: parseBps(50_000),
    expiresAtLedger: parseLedgerSeq(1_000_000),
    heartbeatLedgers: 60,
    unwindBounty: parseTokenAmount(1_000_000n),
    loss: { maxDailyLoss: parseTokenAmount(50_000_000n), maxDrawdownBps: parseBps(2_000) },
  };
}

const RECORDED_HORIZON_PAYLOAD = {
  bids: [{ price: "0.1184893", amount: "0.1291917" }],
  asks: [{ price: "0.1186718", amount: "286.8537518" }],
};

const RECORDED_COINBASE_PAYLOAD = {
  data: { amount: "0.118515", base: "XLM", currency: "USD" },
};

describe("price parsing (no network)", () => {
  it("parses a recorded Horizon SDEX order book into bid/ask/mid with source live", () => {
    const tick = parseHorizonOrderBook(RECORDED_HORIZON_PAYLOAD, XLM_FEED, parseUnixSeconds(1_797_770_000));
    expect(tick.source).toBe("live");
    expect(tick.scenario).toBeUndefined();
    expect(tick.bid).toBe(118_489_300_000_000_000n);
    expect(tick.ask).toBe(118_671_800_000_000_000n);
    expect(tick.price).toBe((tick.bid + tick.ask) / 2n);
    expect(tick.bid <= tick.price && tick.price <= tick.ask).toBe(true);
    expect(price18ToDecimal(tick.price, 4)).toBe("0.1185");
  });

  it("parses a recorded Coinbase spot payload with symmetric spread", () => {
    const tick = parseCoinbaseSpot(RECORDED_COINBASE_PAYLOAD, XLM_FEED, parseUnixSeconds(1_797_770_000));
    expect(tick.source).toBe("live");
    expect(tick.price).toBe(118_515_000_000_000_000n);
    expect(tick.bid < tick.price && tick.price < tick.ask).toBe(true);
  });

  it("falls back to Coinbase when Horizon fails", async () => {
    const calls: string[] = [];
    const tick = await fetchLiveXlmPrice(XLM_FEED, {
      now: () => parseUnixSeconds(1_797_770_001),
      fetchFn: async (url) => {
        calls.push(url);
        if (url.includes("horizon")) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return { ok: true, status: 200, json: async () => RECORDED_COINBASE_PAYLOAD };
      },
    });
    expect(calls.length).toBe(2);
    expect(tick.source).toBe("live");
    expect(tick.price).toBe(118_515_000_000_000_000n);
  });
});

describe("scenario price source", () => {
  const anchorTick: PriceTick = {
    feedId: XLM_FEED,
    price: decimalToPrice18("0.1200"),
    bid: decimalToPrice18("0.1199"),
    ask: decimalToPrice18("0.1201"),
    observedAt: parseUnixSeconds(1_797_770_000),
    source: "live",
  };

  it("labels every scenario tick with source=scenario and scenario name", async () => {
    let clock = 1_797_770_000;
    const src = new ScenarioPriceSource({
      scenario: "crash",
      anchorFetcher: async () => anchorTick,
      now: () => parseUnixSeconds(clock),
    });

    const t0 = await src.pollOnce(XLM_FEED);
    expect(t0.source).toBe("scenario");
    expect(t0.scenario).toBe("crash");
    expect(t0.price).toBe(anchorTick.price);

    clock += 60;
    const t60 = await src.pollOnce(XLM_FEED);
    expect(t60.source).toBe("scenario");
    expect(t60.scenario).toBe("crash");
    // -15% from 0.1200 = 0.1020
    expect(t60.price).toBe(decimalToPrice18("0.1020"));
    expect(t60.bid <= t60.price && t60.price <= t60.ask).toBe(true);

    clock += 30;
    const t90 = await src.pollOnce(XLM_FEED);
    expect(t90.price).toBe(t60.price);
  });

  it("round-trip scenario ramps up then reverses down past the 30s lock window", () => {
    const rt = getScenario("round-trip");
    expect(rt.multiplierAt(0)).toBe(1);
    expect(rt.multiplierAt(35)).toBeCloseTo(1.04, 5);
    expect(rt.multiplierAt(50)).toBeGreaterThan(1.03);
    expect(rt.multiplierAt(105)).toBeCloseTo(0.95, 5);
  });

  it("rally scenario climbs +3% over 40s then stays flat", () => {
    const rally = getScenario("rally");
    expect(rally.multiplierAt(0)).toBe(1);
    expect(rally.multiplierAt(20)).toBeCloseTo(1.015, 5);
    expect(rally.multiplierAt(40)).toBeCloseTo(1.03, 5);
    expect(rally.multiplierAt(90)).toBeCloseTo(1.03, 5);
  });

  it("practice repeats without a jump and stays within 2.5% of where it began", () => {
    const { multiplierAt } = getScenario("practice");
    expect(multiplierAt(0)).toBe(1);
    for (let second = 5; second <= 3 * 720; second += 5) {
      expect(Math.abs(multiplierAt(second) / multiplierAt(second - 5) - 1), `at ${second}`).toBeLessThan(0.0055);
      expect(multiplierAt(second)).toBeGreaterThanOrEqual(1);
      expect(multiplierAt(second)).toBeLessThan(1.025);
      expect(multiplierAt(second)).toBeCloseTo(multiplierAt(second + 720), 10);
    }
  });

  it("rejects unknown scenarios", () => {
    expect(() => getScenario("nonexistent")).toThrow(/Unknown scenario/);
  });
});

describe("switchable price source", () => {
  it("carries every scenario on from the last price, labels ticks, and switches cleanly back to live", async () => {
    let clock = 1_797_770_000;
    let livePriceStr = "0.1200";
    const src = new SwitchablePriceSource({
      clock: new Clock(1, { nowMs: () => clock * 1000, every: () => () => {} }),
      liveFetcher: async (feedId) => ({
        feedId,
        price: decimalToPrice18(livePriceStr),
        bid: decimalToPrice18(livePriceStr),
        ask: decimalToPrice18(livePriceStr),
        observedAt: parseUnixSeconds(clock),
        source: "live",
      }),
    });

    expect(src.activeScenario()).toBeNull();
    const live1 = await src.pollOnce(XLM_FEED);
    expect(live1.source).toBe("live");
    expect(live1.scenario).toBeUndefined();
    expect(live1.price).toBe(decimalToPrice18("0.1200"));

    src.setScenario("rally");
    expect(src.activeScenario()).toBe("rally");
    expect(src.kind).toBe("scenario");

    const r0 = await src.pollOnce(XLM_FEED);
    expect(r0.source).toBe("scenario");
    expect(r0.scenario).toBe("rally");
    expect(r0.price).toBe(decimalToPrice18("0.1200"));

    clock += 40;
    const r40 = await src.pollOnce(XLM_FEED);
    expect(r40.source).toBe("scenario");
    expect(r40.scenario).toBe("rally");
    expect(r40.price).toBe(decimalToPrice18("0.1236"));

    src.setScenario("crash");
    expect(src.activeScenario()).toBe("crash");
    clock += 60;
    const c60 = await src.pollOnce(XLM_FEED);
    expect(c60.source).toBe("scenario");
    expect(c60.scenario).toBe("crash");
    // -15% from where the rally left it
    expect(c60.price).toBe(decimalToPrice18("0.10506"));

    livePriceStr = "0.1215";
    clock += 5;
    src.setScenario(null);
    expect(src.activeScenario()).toBeNull();
    expect(src.kind).toBe("live");

    const live2 = await src.pollOnce(XLM_FEED);
    expect(live2.source).toBe("live");
    expect(live2.scenario).toBeUndefined();
    expect(live2.price).toBe(decimalToPrice18("0.1215"));
  });
});

describe("replay price source and registry", () => {
  it("loads the bundled historical XLM/USD fixture deterministically", () => {
    const fixture = loadCandleFixture();
    expect(fixture.symbol).toBe("XLM-USD");
    expect(fixture.source).toContain("Coinbase");
    expect(fixture.candles.length).toBeGreaterThan(100);

    const src = createPriceSource("replay") as ReplayPriceSource;
    expect(src.kind).toBe("replay");
    const emitted: PriceTick[] = [];
    const unsub = src.subscribe(XLM_FEED, (t) => emitted.push(t));
    const count = src.emitAll(XLM_FEED, 10);
    unsub();

    expect(count).toBe(10);
    expect(emitted.length).toBe(10);
    expect(emitted.every((t) => t.source === "replay" && t.scenario === undefined)).toBe(true);
    expect(src.latest(XLM_FEED)).toEqual(emitted[9]);
  });
});

describe("live price source when every upstream fails", () => {
  it("re-emits the last good tick with its original timestamp, which the risk engine pauses on", async () => {
    let up = true;
    const firstAt = 1_797_770_000;
    const src = new LivePriceSource({
      intervalMs: 10,
      now: () => parseUnixSeconds(firstAt),
      fetchFn: async () =>
        up
          ? { ok: true, status: 200, json: async () => RECORDED_COINBASE_PAYLOAD }
          : { ok: false, status: 503, json: async () => ({}) },
    });
    const seen: PriceTick[] = [];
    const unsub = src.subscribe(XLM_FEED, (t) => {
      seen.push(t);
      up = false;
    });
    await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(2));
    unsub();

    expect(seen[1]).toEqual(seen[0]);
    const risk = evaluateRisk(
      null,
      { spot: null, perp: null, tick: seen[1]!, positions: [], equity: parseTokenAmount(200_000_000n), mode: "Normal" },
      replayLimits(),
      parseUnixSeconds(firstAt + 120),
    );
    expect(risk.intent).toEqual({ kind: "set-mode", to: "Paused" });
  });
});
