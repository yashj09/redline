import { nativeToScVal } from "@stellar/stellar-sdk";
import { MAINNET_MARKET } from "./mainnet.js";
import { MARKET_CONTEXT_SOURCES } from "./market-context.js";
import { STRATEGIES } from "./strategies/index.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parsePrice18,
  type MarketContextSource,
  parseStrategyId,
  parseTokenAmount,
  parseUnixSeconds,
  type Mandate,
  type PriceTick,
  type Venue,
} from "./domain.js";
import {
  InMemoryDecisionSink,
  JsonlDecisionSink,
  readLatestSignedReport,
  readRecentDecisions,
} from "./decision-log.js";
import { heartbeatIntervalLedgers } from "./heartbeat.js";
import { decimalToPrice18 } from "./prices/decimal.js";
import { Runner, isTransientError } from "./runner.js";
import { RpcHttpError, SimulationError, TransientRpcError } from "./stellar.js";
import { createTrendStrategy } from "./strategies/trend.js";
import { SimulatedVenueAdapter } from "./venues/simulated.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const TOKEN = parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU");
const ROUTER = parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const OWNER = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
const AGENT = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
const VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

function makeReplayMandate(): Mandate {
  return {
    id: MANDATE_ID,
    owner: OWNER,
    agent: AGENT,
    token: TOKEN,
    router: ROUTER,
    strategy: parseStrategyId("trend-follower"),
    mode: "Normal",
    lifecycle: "Active",
    lastHeartbeatLedger: parseLedgerSeq(100),
    limits: {
      venues: [VENUE],
      maxOrderNotional: parseTokenAmount(200_000_000n),
      maxPositionNotional: parseTokenAmount(400_000_000n),
      maxLeverageBps: parseBps(50_000),
      expiresAtLedger: parseLedgerSeq(1_000_000),
      heartbeatLedgers: 60,
      unwindBounty: parseTokenAmount(1_000_000n),
      loss: {
        maxDailyLoss: parseTokenAmount(50_000_000n),
        maxDrawdownBps: parseBps(2_000),
      },
    },
  };
}

describe("runner replay determinism and decision log", () => {
  it("produces deep-equal decision logs across two replay runs and matches golden summary", async () => {
    const runOnce = async () => {
      const sink = new InMemoryDecisionSink();
      const runner = new Runner({
        runMode: "replay",
        mandate: makeReplayMandate(),
        venue: VENUE,
        strategy: createTrendStrategy({ market: MARKET }),
        initialSimulatedBalance: parseTokenAmount(200_000_000n), // 20 USDC
        decisionSink: sink,
      });
      const summary = await runner.run();
      return { summary, decisions: sink.records };
    };

    const run1 = await runOnce();
    const run2 = await runOnce();

    expect(run1.decisions).toEqual(run2.decisions);
    expect(run1.summary).toEqual(run2.summary);
    expect(run1.summary.opens).toBeGreaterThanOrEqual(1);
    expect(run1.summary.closes).toBeGreaterThanOrEqual(1);
    expect(run1.summary.heartbeats).toEqual([]);
    // Golden summary pinned against packages/core/fixtures/xlm-usd-1m.json.
    expect({
      ticksProcessed: run1.summary.ticksProcessed,
      decisionsLogged: run1.summary.decisionsLogged,
      opens: run1.summary.opens,
      closes: run1.summary.closes,
      finalEquity: run1.summary.finalEquity,
      finalMode: run1.summary.finalMode,
    }).toEqual({
      ticksProcessed: 350,
      decisionsLogged: 350,
      opens: 2,
      closes: 1,
      finalEquity: parseTokenAmount(199_184_118n),
      finalMode: "Normal",
    });
  });

  it("stops cleanly on untilRoundTrip once one open is fully closed and flat", async () => {
    const sink = new InMemoryDecisionSink();
    const runner = new Runner({
      runMode: "replay",
      mandate: makeReplayMandate(),
      venue: VENUE,
      strategy: createTrendStrategy({ market: MARKET }),
      initialSimulatedBalance: parseTokenAmount(200_000_000n),
      untilRoundTrip: true,
      decisionSink: sink,
    });
    const summary = await runner.run();
    expect(summary.roundTripComplete).toBe(true);
    expect(summary.opens).toBe(1);
    expect(summary.closes).toBe(1);
    expect(summary.ticksProcessed).toBeLessThan(350);
  });

  it("persists decisions as JSONL with bigint decimal strings and stores latest signed report", async () => {
    const dir = mkdtempSync(join(tmpdir(), "redline-log-"));
    try {
      const decisionsFile = join(dir, "decisions.jsonl");
      const sink = new JsonlDecisionSink(decisionsFile);
      const runner = new Runner({
        runMode: "replay",
        mandate: makeReplayMandate(),
        venue: VENUE,
        strategy: createTrendStrategy({ market: MARKET }),
        initialSimulatedBalance: parseTokenAmount(200_000_000n),
        maxTicks: 5,
        decisionSink: sink,
      });
      await runner.run();

      const lines = readFileSync(decisionsFile, "utf8").trim().split("\n");
      expect(lines.length).toBe(5);
      const recent = readRecentDecisions(decisionsFile, 3);
      expect(recent.length).toBe(3);
      expect(typeof recent[0]!.observation.equity).toBe("string");

      sink.saveLatestReport({
        market: MARKET,
        signedHex: "aa".repeat(352),
        observedAt: 1_797_770_000,
        savedAt: 1_797_770_001,
      });
      const loaded = readLatestSignedReport(decisionsFile);
      expect(loaded?.market).toBe(MARKET);
      expect(loaded?.observedAt).toBe(1_797_770_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("computes heartbeat interval as max(1, floor(heartbeatLedgers / 3))", () => {
    expect(heartbeatIntervalLedgers(60)).toBe(20);
    expect(heartbeatIntervalLedgers(12)).toBe(4);
    expect(heartbeatIntervalLedgers(2)).toBe(1);
  });

  it("logs transient execution errors and continues processing subsequent ticks", async () => {
    const sink = new InMemoryDecisionSink();
    const errors: unknown[] = [];
    const sim = new SimulatedVenueAdapter({
      venue: VENUE,
      initialBalance: parseTokenAmount(200_000_000n),
    });

    let failNext = true;
    const flakyAdapter: typeof sim = Object.create(sim);
    flakyAdapter.execute = async (mandate, intent, tick) => {
      if (intent.kind === "open" && failNext) {
        failNext = false;
        throw new Error("RPC timeout: txBadSeq");
      }
      return sim.execute(mandate, intent, tick);
    };

    const runner = new Runner({
      runMode: "paper",
      contextSource: { latest: async () => ({ spot: null, perp: null }) },
      mandate: makeReplayMandate(),
      venue: VENUE,
      strategy: createTrendStrategy({ market: MARKET, warmupTicks: 1, entryThresholdBps: 5 }),
      venueAdapter: flakyAdapter,
      decisionSink: sink,
      continueOnTransientError: true,
      onError: (e) => errors.push(e),
    });

    const makeTick = (price: string, ts: number): PriceTick => ({
      feedId: FEED,
      price: decimalToPrice18(price),
      bid: decimalToPrice18(price),
      ask: decimalToPrice18(price),
      observedAt: parseUnixSeconds(ts),
      source: "live",
    });

    const nowSec = Math.floor(Date.now() / 1000);
    await runner.processTick(makeTick("0.1200", nowSec));
    await runner.processTick(makeTick("0.1220", nowSec + 1));
    await runner.processTick(makeTick("0.1240", nowSec + 2));

    expect(errors.length).toBe(1);
    const blocked = sink.records.find(
      (d) => d.verdict.kind === "blocked" && d.verdict.reason.includes("txBadSeq"),
    );
    expect(blocked).toBeDefined();
    expect(blocked?.outcome.kind).toBe("skipped");
    const succeeded = sink.records.find((d) => d.intent.kind === "open" && d.outcome.kind === "simulated");
    expect(succeeded).toBeDefined();
  });

  it.each([
    ["TransientRpcError", new TransientRpcError("missing close time"), true],
    ["JSON-RPC internal error object", { code: -32603, message: "could not get latest ledger" }, true],
    ["JSON-RPC invalid params object", { code: -32602, message: "invalid parameters" }, false],
    ["RpcHttpError 429", new RpcHttpError(429, "HTTP 429 from horizon"), true],
    ["RpcHttpError 503", new RpcHttpError(503, "RPC simulateTransaction returned 503"), true],
    ["SimulationError #740 StalePrice", new SimulationError("stale", "HostError: Error(Contract, #740)"), true],
    ["DOMException TimeoutError", new DOMException("The operation timed out", "TimeoutError"), true],
    ["AbortError", Object.assign(new Error("aborted"), { name: "AbortError" }), true],
    ["fetch TypeError with ECONNRESET cause", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }), true],
    ["undici connect timeout", Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" }), true],
    ["axios-like HTTP 502", Object.assign(new Error("bad gateway"), { response: { status: 502 } }), true],
    ["TRY_AGAIN_LATER", new Error("sendTransaction=TRY_AGAIN_LATER: unknown"), true],
    ["txBadSeq", new Error("txBadSeq"), true],
    ["Transaction NOT_FOUND", new Error("Transaction NOT_FOUND"), true],
    ["stale report", new Error("stale report rejected"), true],
    ["RpcHttpError 400", new RpcHttpError(400, "HTTP 400 Bad Request"), false],
    ["RpcHttpError 404", new RpcHttpError(404, "HTTP 404 Not Found"), false],
    ["SimulationError #4 ModeForbids", new SimulationError("mode", "HostError: Error(Contract, #4)"), false],
    ["programming TypeError", new TypeError("Cannot read properties of undefined (reading 'id')"), false],
    ["testnet guard error", new Error("Submission is restricted to testnet"), false],
    ["missing account error", new Error("Account not found: GABC"), false],
    ["unknown generic error", new Error("unexpected bug"), false],
  ] as const)("classifies %s as transient=%s", (_label, err, expected) => {
    expect(isTransientError(err)).toBe(expected);
  });

  it("stops the runner and surfaces non-transient errors through onError even when continueOnTransientError is true", async () => {
    const errors: unknown[] = [];
    let heartbeatStopped = false;
    const sim = new SimulatedVenueAdapter({
      venue: VENUE,
      initialBalance: parseTokenAmount(200_000_000n),
    });
    const brokenAdapter: typeof sim = Object.create(sim);
    brokenAdapter.positions = async () => {
      throw new TypeError("Cannot read properties of undefined (reading 'notional')");
    };

    const runner = new Runner({
      runMode: "paper",
      contextSource: { latest: async () => ({ spot: null, perp: null }) },
      mandate: makeReplayMandate(),
      venue: VENUE,
      strategy: createTrendStrategy({ market: MARKET }),
      venueAdapter: brokenAdapter,
      heartbeatController: {
        start() {},
        async stop() {
          heartbeatStopped = true;
        },
        setSending() {},
        isSending: () => true,
        records: () => [],
      },
      continueOnTransientError: true,
      onError: (e) => errors.push(e),
      priceSource: {
        kind: "live",
        latest: () => undefined,
        subscribe: (_feed, onTick) => {
          queueMicrotask(() => {
            const p = decimalToPrice18("0.12");
            onTick({
              feedId: FEED,
              price: p,
              bid: p,
              ask: p,
              observedAt: parseUnixSeconds(Math.floor(Date.now() / 1000)),
              source: "live",
            });
          });
          return () => {};
        },
      },
    });

    await expect(runner.run()).rejects.toThrow("Cannot read properties of undefined");
    expect(errors).toHaveLength(1);
    expect(heartbeatStopped).toBe(true);
  });
});

describe("strategy replays", () => {
  it.each([
    ["breakout", 7, 197_091_201n, ["short", "long", "short", "short", "long", "long", "short"]],
    ["carry", 2, 198_539_673n, ["short", "long"]],
    ["basis", 0, 200_000_000n, []],
  ] as const)("pins %s decisions and equity", async (kind, trades, finalEquity, sides) => {
    async function replay() {
      const sink = new InMemoryDecisionSink();
      const summary = await new Runner({
        runMode: "replay", mandate: makeReplayMandate(), venue: VENUE,
        strategy: STRATEGIES[kind].create(MARKET), decisionSink: sink,
        initialSimulatedBalance: parseTokenAmount(200_000_000n),
      }).run();
      return { summary, decisions: sink.records };
    }
    const first = await replay();
    expect(await replay()).toEqual(first);
    expect(first.summary).toMatchObject({
      ticksProcessed: 350, decisionsLogged: 350, opens: trades, closes: trades, finalEquity,
    });
    expect(first.decisions.flatMap(d => d.intent.kind === "open" ? [d.intent.side] : [])).toEqual(sides);
    expect(first.decisions.filter(d => d.intent.kind === "hold")).toHaveLength(350 - trades * 2);
  });

  it("trades an injected SDEX dislocation both ways and exits when it converges", async () => {
    const real = MARKET_CONTEXT_SOURCES.replay({ market: MARKET });
    const shiftBps = (minute: number) =>
      minute >= 100 && minute < 110 ? -60n : minute >= 200 && minute < 210 ? 60n : 0n;
    let start: number | undefined;
    const contextSource: MarketContextSource = {
      async latest(tick) {
        start ??= tick.observedAt;
        const context = await real.latest(tick);
        const shift = shiftBps((tick.observedAt - start) / 60);
        const mid = context.spot && parsePrice18(context.spot.bid * (10_000n + shift) / 10_000n);
        return { ...context, spot: context.spot && mid && { ...context.spot, bid: mid, ask: mid } };
      },
    };
    async function replay() {
      start = undefined;
      const sink = new InMemoryDecisionSink();
      await new Runner({
        runMode: "replay", mandate: makeReplayMandate(), venue: VENUE, contextSource,
        strategy: STRATEGIES.basis.create(MARKET), decisionSink: sink,
        initialSimulatedBalance: parseTokenAmount(200_000_000n),
      }).run();
      return sink.records;
    }
    const first = await replay();
    expect(await replay()).toEqual(first);
    const trades = first.flatMap(d => d.intent.kind === "open" || d.intent.kind === "reduce"
      ? [[d.intent.kind, d.intent.side, d.rationale.match(/rich|cheap|converged|reversed/)?.[0]]] : []);
    expect(trades.map(([kind, side]) => [kind, side])).toEqual([
      ["open", "short"], ["reduce", "short"], ["open", "long"], ["reduce", "long"],
    ]);
    expect(trades[0]![2]).toBe("rich");
    expect(trades[2]![2]).toBe("cheap");
  });
});

it("runs a keyless shadow round trip with only Coinbase and Horizon GETs and RPC simulations", async () => {
  vi.useFakeTimers();
  try {
    const venue = { ...VENUE, market: MAINNET_MARKET };
    const base = makeReplayMandate();
    const mandate = { ...base, limits: { ...base.limits, venues: [venue] } };
    const sink = new InMemoryDecisionSink();
    const prices = ["0.111", "0.110", "0.110"];
    const data = {
      accrued_at: 100n, funding_rate: 123n, funding_min: 1n, borrow_rate: 2n,
      increased_borrow_rate: 3n, tokens: { long: 4n, short: 5n }, notional: { long: 6n, short: 7n },
    };
    const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("coinbase")) return Response.json({ data: { amount: prices.shift() } });
      if (String(url).includes("horizon")) {
        return Response.json({ bids: [{ price: "0.109" }], asks: [{ price: "0.111" }] });
      }
      return Response.json({ result: { results: [{ xdr: nativeToScVal(data).toXDR("base64") }] } });
    });
    const options = {
      runMode: "shadow" as const, mandate, venue, fetchFn, decisionSink: sink,
      strategy: STRATEGIES.basis.create(venue.market), intervalMs: 31_000, maxTicks: 3,
    };
    expect(() => new Runner({ ...options, venueAdapter: new SimulatedVenueAdapter({ venue }) })).toThrow("keyless");
    const run = new Runner(options).run();
    await vi.advanceTimersByTimeAsync(62_000);
    expect(await run).toMatchObject({ opens: 1, closes: 1, heartbeats: [], roundTripComplete: true });
    expect(sink.records.map(d => d.intent.kind)).toEqual(["open", "reduce", "hold"]);
    expect(sink.records.map(d => d.outcome.kind)).toEqual(["shadow", "shadow", "skipped"]);
    expect(sink.records[0]?.outcome).toMatchObject({ hypotheticalFill: sink.records[0]?.observation.tick.bid });
    expect(sink.records[1]?.outcome).toMatchObject({ hypotheticalFill: sink.records[1]?.observation.tick.ask });
    for (const { observation } of sink.records) {
      expect(observation.tick).toMatchObject({ source: "mainnet", markProxy: "coinbase" });
      expect(observation.spot?.venue).toBe("sdex");
      expect(observation.perp).toBeNull();
    }
    for (const [url, init] of fetchFn.mock.calls) {
      expect(String(url).includes("horizon") || String(url).includes("coinbase")).toBe(true);
      expect(init?.method ?? "GET").toBe("GET");
    }

    // Carry needs perp only: verify RPC simulateTransaction runs and Horizon SDEX is never fetched.
    fetchFn.mockClear();
    prices.push("0.111");
    const carrySink = new InMemoryDecisionSink();
    const carryRun = new Runner({
      ...options,
      strategy: STRATEGIES.carry.create(venue.market),
      decisionSink: carrySink,
      maxTicks: 1,
    }).run();
    await vi.advanceTimersByTimeAsync(1_000);
    await carryRun;
    expect(carrySink.records[0]?.observation.perp?.network).toBe("mainnet");
    expect(carrySink.records[0]?.observation.spot).toBeNull();
    const methods = [];
    for (const [url, init] of fetchFn.mock.calls) {
      expect(String(url)).not.toContain("horizon");
      if (!String(url).includes("coinbase")) {
        methods.push(JSON.parse(String(init?.body)).method);
      }
    }
    expect(methods).not.toContain("sendTransaction");
    expect(methods).toEqual(["simulateTransaction", "simulateTransaction"]);

    // Trend needs neither spot nor perp: only Coinbase mark proxy is fetched.
    fetchFn.mockClear();
    prices.push("0.111");
    const trendSink = new InMemoryDecisionSink();
    const trendRun = new Runner({
      ...options,
      strategy: STRATEGIES.trend.create(venue.market),
      decisionSink: trendSink,
      maxTicks: 1,
    }).run();
    await vi.advanceTimersByTimeAsync(1_000);
    await trendRun;
    expect(trendSink.records[0]?.observation.spot).toBeNull();
    expect(trendSink.records[0]?.observation.perp).toBeNull();
    expect(fetchFn.mock.calls.every(([url]) => String(url).includes("coinbase"))).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("skips ticks while an owner cash flow is held, so it never reads as a loss", async () => {
  const mandate = makeReplayMandate();
  const adapter = new SimulatedVenueAdapter({
    venue: VENUE, initialBalance: parseTokenAmount(200_000_000n), initialMode: "Normal", initialLifecycle: "Active",
  });
  const sink = new InMemoryDecisionSink();
  const runner = new Runner({
    runMode: "replay", mandate, venue: VENUE, strategy: createTrendStrategy({ market: MARKET }),
    venueAdapter: adapter, decisionSink: sink,
    contextSource: { latest: async () => ({ spot: null, perp: null }) },
  });
  const price = decimalToPrice18("0.12");
  const tick = (sec: number): PriceTick => ({
    feedId: FEED, price, bid: price, ask: price, observedAt: parseUnixSeconds(1_798_000_000 + sec), source: "replay",
  });
  await runner.processTick(tick(0));
  const before = sink.records.length;

  await runner.withTicksHeld(async () => {
    await runner.processTick(tick(1));
    expect(sink.records).toHaveLength(before);
  });
  await runner.processTick(tick(2));
  expect(sink.records.length).toBeGreaterThan(before);

  await expect(runner.withTicksHeld(async () => { throw new Error("tx failed"); })).rejects.toThrow("tx failed");
  const afterFailure = sink.records.length;
  await runner.processTick(tick(3));
  expect(sink.records.length).toBeGreaterThan(afterFailure);
});
