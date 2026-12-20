import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseStrategyId,
  parseTokenAmount,
  type Mandate,
  type Venue,
} from "./domain.js";
import {
  InMemoryDecisionSink,
  JsonlDecisionSink,
  readLatestSignedReport,
  readRecentDecisions,
} from "./decision-log.js";
import { heartbeatIntervalLedgers } from "./heartbeat.js";
import { Runner } from "./runner.js";
import { createTrendStrategy } from "./strategies/trend.js";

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
});
