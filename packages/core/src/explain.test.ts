import { describe, expect, it } from "vitest";
import { BLEND_V2_1_POOL, BLEND_V2_POOL, PORTAGE_TESTNET_RECEIVER } from "./blend.js";
import {
  parseContractId,
  parseFeedId,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  type Decision,
  type Intent,
  type Outcome,
  type Verdict,
} from "./domain.js";
import { explainDecision } from "./explain.js";
import { decimalToPrice18 } from "./prices/decimal.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const TX_HASH = parseTxHash("a".repeat(64));

const STELLAR_ADDR_RE = /\b[GCS][A-Z2-7]{55}\b/;
const HEX_64_RE = /\b[0-9a-f]{64}\b/i;

const INTENTS: readonly Intent[] = [
  { kind: "hold" },
  {
    kind: "open",
    market: MARKET,
    side: "long",
    notional: parseTokenAmount(100_000_000n),
    margin: parseTokenAmount(30_000_000n),
  },
  {
    kind: "open",
    market: MARKET,
    side: "short",
    notional: parseTokenAmount(100_000_000n),
    margin: parseTokenAmount(30_000_000n),
    fundFrom: BLEND_V2_POOL,
  },
  {
    kind: "reduce",
    market: MARKET,
    side: "long",
    notional: parseTokenAmount(50_000_000n),
  },
  {
    kind: "reduce",
    market: MARKET,
    side: "short",
    notional: "all",
  },
  { kind: "set-mode", to: "ReduceOnly" },
  { kind: "supply-idle", pool: BLEND_V2_POOL, amount: parseTokenAmount(140_000_000n) },
  { kind: "recall-idle", pool: BLEND_V2_POOL, amount: parseTokenAmount(20_000_000n) },
  { kind: "recall-idle", pool: BLEND_V2_POOL, amount: "all" },
  { kind: "refinance", toPool: BLEND_V2_1_POOL, receiver: PORTAGE_TESTNET_RECEIVER },
];

const VERDICTS: readonly Verdict[] = [
  { kind: "allowed" },
  { kind: "blocked", by: "mode", reason: "Mandate is in Stopped mode" },
  { kind: "blocked", by: "limit", reason: "exceeds maxOrderNotional" },
  { kind: "blocked", by: "loss", reason: "daily loss limit hit" },
  { kind: "blocked", by: "chain", reason: "venue not allowlisted" },
];

const OUTCOMES: readonly Outcome[] = [
  { kind: "simulated", fillPrice: decimalToPrice18("0.1234") },
  { kind: "shadow", hypotheticalFill: decimalToPrice18("0.1235") },
  { kind: "submitted", txHash: TX_HASH, status: "SUCCESS" },
  { kind: "submitted", txHash: TX_HASH, status: "FAILED", error: "Contract error #4 ModeForbids" },
  { kind: "logged" },
  { kind: "skipped" },
];

function makeDecision(intent: Intent, verdict: Verdict, outcome: Outcome): Decision {
  const px = decimalToPrice18("0.1234");
  return {
    id: "d-test-1",
    at: parseUnixSeconds(1_798_000_000),
    mandate: MANDATE,
    strategy: parseStrategyId("trend-follower"),
    runMode: "paper",
    observation: {
      spot: null,
      perp: null,
      tick: {
        feedId: FEED,
        price: px,
        bid: px,
        ask: px,
        observedAt: parseUnixSeconds(1_798_000_000),
        source: "live",
      },
      positions: [],
      equity: parseTokenAmount(200_000_000n),
      mode: "Normal",
      loan: null,
    },
    intent,
    rationale: "unit test rationale",
    verdict,
    outcome,
  };
}

describe("explainDecision", () => {
  it("produces deterministic plain-English text for every intent x verdict x outcome combination without addresses or hashes", () => {
    let count = 0;
    for (const intent of INTENTS) {
      for (const verdict of VERDICTS) {
        for (const outcome of OUTCOMES) {
          const d = makeDecision(intent, verdict, outcome);
          const first = explainDecision(d);
          const second = explainDecision(d);
          expect(first).toBe(second);
          expect(first.length).toBeGreaterThan(25);
          expect(first).toContain("$0.1234");
          expect(first).toContain("20.00 USDC");
          expect(first).not.toMatch(STELLAR_ADDR_RE);
          expect(first).not.toMatch(HEX_64_RE);
          count += 1;
        }
      }
    }
    expect(count).toBe(INTENTS.length * VERDICTS.length * OUTCOMES.length);
  });

  it("mentions scenario overrides when the tick source is a scenario", () => {
    const base = makeDecision({ kind: "hold" }, { kind: "allowed" }, { kind: "skipped" });
    const withScenario: Decision = {
      ...base,
      observation: {
        ...base.observation,
        tick: { ...base.observation.tick, source: "scenario", scenario: "crash" },
      },
    };
    expect(explainDecision(withScenario)).toContain('under the "crash" scenario');
  });
});
