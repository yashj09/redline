import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseStrategyId,
  parseTokenAmount,
  parseUnixSeconds,
  type Mandate,
  type Mode,
  type Observation,
  type PositionView,
  type Venue,
} from "./domain.js";
import { decimalToPrice18 } from "./prices/decimal.js";
import { evaluateVerdict } from "./verdict.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const OTHER_MARKET = parseContractId("CDGHL3PVQWUPV5KRYHLF7ZKCISB5ROEVBDBNJ64VTAJ43UDGSXWXLN4G");
const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const TOKEN = parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU");
const ROUTER = parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

function makeMandate(mode: Mode = "Normal"): Mandate {
  return {
    id: MANDATE_ID,
    owner: parseAccountId(Keypair.random().publicKey()),
    agent: parseAccountId(Keypair.random().publicKey()),
    token: TOKEN,
    router: ROUTER,
    strategy: parseStrategyId("trend-follower"),
    mode,
    lifecycle: "Active",
    lastHeartbeatLedger: parseLedgerSeq(100),
    limits: {
      venues: [VENUE],
      maxOrderNotional: parseTokenAmount(200_000_000n), // 20 USDC
      maxPositionNotional: parseTokenAmount(400_000_000n), // 40 USDC
      maxLeverageBps: parseBps(50_000), // 5x
      expiresAtLedger: parseLedgerSeq(1_000),
      heartbeatLedgers: 60,
      unwindBounty: parseTokenAmount(1_000_000n),
      loss: {
        maxDailyLoss: parseTokenAmount(50_000_000n),
        maxDrawdownBps: parseBps(1_000),
      },
    },
  };
}

function makeObs(mode: Mode, positions: readonly PositionView[] = [], observedAt = 1050): Observation {
  return {
    tick: {
      feedId: FEED,
      price: decimalToPrice18("0.1200"),
      bid: decimalToPrice18("0.1199"),
      ask: decimalToPrice18("0.1201"),
      observedAt: parseUnixSeconds(observedAt),
      source: "live",
    },
    positions,
    equity: parseTokenAmount(200_000_000n),
    mode,
  };
}

describe("pre-trade verdict", () => {
  it("allows valid open within caps and reserve", () => {
    const mandate = makeMandate("Normal");
    const v = evaluateVerdict(
      mandate,
      makeObs("Normal"),
      {
        kind: "open",
        market: MARKET,
        side: "long",
        notional: parseTokenAmount(100_000_000n),
        margin: parseTokenAmount(30_000_000n),
      },
      { idleBalance: parseTokenAmount(200_000_000n), currentLedger: parseLedgerSeq(500) },
    );
    expect(v).toEqual({ kind: "allowed" });
  });

  it("blocks open violating mode, venue allowlist, order cap, leverage cap, position cap, expiry, loss, or reserve", () => {
    const mandate = makeMandate("Normal");
    const validOpen = {
      kind: "open" as const,
      market: MARKET,
      side: "long" as const,
      notional: parseTokenAmount(100_000_000n),
      margin: parseTokenAmount(30_000_000n),
    };

    expect(
      evaluateVerdict(mandate, makeObs("ReduceOnly"), validOpen, {
        idleBalance: parseTokenAmount(200_000_000n),
      }),
    ).toMatchObject({ kind: "blocked", by: "mode" });

    expect(
      evaluateVerdict(mandate, makeObs("Normal"), { ...validOpen, market: OTHER_MARKET }, {
        idleBalance: parseTokenAmount(200_000_000n),
      }),
    ).toMatchObject({ kind: "blocked", by: "limit" });

    expect(
      evaluateVerdict(
        mandate,
        makeObs("Normal"),
        { ...validOpen, notional: parseTokenAmount(250_000_000n), margin: parseTokenAmount(100_000_000n) },
        { idleBalance: parseTokenAmount(200_000_000n) },
      ),
    ).toMatchObject({ kind: "blocked", by: "limit" });

    // 10 USDC notional / 1 USDC margin = 10x > 5x cap
    expect(
      evaluateVerdict(
        mandate,
        makeObs("Normal"),
        { ...validOpen, margin: parseTokenAmount(10_000_000n) },
        { idleBalance: parseTokenAmount(200_000_000n) },
      ),
    ).toMatchObject({ kind: "blocked", by: "limit" });

    // Existing 35 USDC + 10 USDC > 40 USDC position cap
    const existingPos: PositionView = {
      venue: VENUE,
      side: "long",
      notional: parseTokenAmount(350_000_000n),
      margin: parseTokenAmount(100_000_000n),
      entryPrice: decimalToPrice18("0.1200"),
      unlocksAt: parseUnixSeconds(1000),
    };
    expect(
      evaluateVerdict(mandate, makeObs("Normal", [existingPos]), validOpen, {
        idleBalance: parseTokenAmount(200_000_000n),
      }),
    ).toMatchObject({ kind: "blocked", by: "limit" });

    // Expired mandate
    expect(
      evaluateVerdict(mandate, makeObs("Normal"), validOpen, {
        idleBalance: parseTokenAmount(200_000_000n),
        currentLedger: parseLedgerSeq(1_000),
      }),
    ).toMatchObject({ kind: "blocked", by: "limit" });

    // Loss tripped
    expect(
      evaluateVerdict(mandate, makeObs("Normal"), validOpen, {
        idleBalance: parseTokenAmount(200_000_000n),
        lossTripped: true,
      }),
    ).toMatchObject({ kind: "blocked", by: "loss" });

    // Exec-fee reserve violated (idle = 3.02 USDC for 3.00 margin leaves only 0.01 < 0.02 reserve)
    expect(
      evaluateVerdict(mandate, makeObs("Normal"), validOpen, {
        idleBalance: parseTokenAmount(30_200_000n),
      }),
    ).toMatchObject({ kind: "blocked", by: "limit" });
  });

  it("blocks reduce when locked or in Paused/Stopped, and blocks agent loosening set-mode", () => {
    const mandate = makeMandate("ReduceOnly");
    const pos: PositionView = {
      venue: VENUE,
      side: "long",
      notional: parseTokenAmount(100_000_000n),
      margin: parseTokenAmount(30_000_000n),
      entryPrice: decimalToPrice18("0.1200"),
      unlocksAt: parseUnixSeconds(1060),
    };

    expect(
      evaluateVerdict(
        mandate,
        makeObs("ReduceOnly", [pos], 1050),
        { kind: "reduce", market: MARKET, side: "long", notional: "all" },
        { idleBalance: parseTokenAmount(10_000_000n) },
      ),
    ).toMatchObject({ kind: "blocked", by: "chain" });

    expect(
      evaluateVerdict(
        mandate,
        makeObs("ReduceOnly", [pos], 1061),
        { kind: "reduce", market: MARKET, side: "long", notional: "all" },
        { idleBalance: parseTokenAmount(10_000_000n) },
      ),
    ).toEqual({ kind: "allowed" });

    expect(
      evaluateVerdict(
        mandate,
        makeObs("Paused", [pos], 1061),
        { kind: "reduce", market: MARKET, side: "long", notional: "all" },
        { idleBalance: parseTokenAmount(10_000_000n) },
      ),
    ).toMatchObject({ kind: "blocked", by: "mode" });

    expect(
      evaluateVerdict(
        mandate,
        makeObs("ReduceOnly"),
        { kind: "set-mode", to: "Normal" },
        { idleBalance: parseTokenAmount(10_000_000n) },
      ),
    ).toMatchObject({ kind: "blocked", by: "mode" });
  });
});
