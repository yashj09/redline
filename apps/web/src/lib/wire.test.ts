import { describe, expect, it } from "vitest";
import {
  formatPrice18,
  formatSignedUsdc,
  formatUsdc,
  parseConsoleState,
  parseDecisionView,
  parsePrice18,
  parseStrategyOption,
  parseTokenAmount,
  parseUnwindResult,
  parseUsdcInputToTokenAmount,
} from "./wire.js";

const VALID_OWNER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const VALID_MANDATE = "CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW";
const VALID_HASH = "a".repeat(64);

describe("web wire parse module", () => {
  it("parses ConsoleState JSON with decimal-string BigInts back into branded types", () => {
    const raw = {
      network: "testnet",
      runMode: "live",
      now: 1797770022,
      clockSpeed: 10,
      owner: { address: VALID_OWNER, kind: "demo" },
      strategies: [
        {
          mandateId: VALID_MANDATE,
          strategy: "trend-follower",
          runMode: "live",
          mode: "Normal",
          lifecycle: "Active",
          unwindable: null,
          equity: "201500000",
          pnl: "1500000",
          withdrawable: "171400000",
          position: {
            side: "long",
            notional: "100000000",
            margin: "30000000",
            entryPrice: "123600000000000000",
            unrealizedPnl: "1500000",
            unlocksAt: 1797770050,
          },
          health: "ok",
          limits: {
            maxOrderNotional: "200000000",
            maxPositionNotional: "200000000",
            maxLeverageBps: 50_000,
            maxDailyLoss: "5000000",
            maxDrawdownBps: 250,
            heartbeatLedgers: 12,
            expiresAtLedger: 18_280,
            unwindBounty: "1000000",
          },
          usage: { inMarket: "100000000", leverageBps: 33_333, dailyLoss: "1200000", drawdownBps: 60 },
          heartbeat: {
            lastLedger: 2000,
            currentLedger: 2003,
            lapsesAtLedger: 2013,
            sending: true,
          },
          agentRunning: true,
        },
      ],
      feed: {
        source: "scenario",
        scenario: "rally",
        price: "123600000000000000",
        observedAt: 1797770020,
      },
      txs: [
        {
          at: 1797770020,
          mandateId: VALID_MANDATE,
          label: "open long",
          hash: VALID_HASH,
          status: "SUCCESS",
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${VALID_HASH}`,
        },
      ],
    };

    const parsed = parseConsoleState(raw);
    expect(parsed.runMode).toBe("live");
    expect(parsed.now).toBe(1797770022);
    expect(parsed.clockSpeed).toBe(10);
    expect(() => parseConsoleState({ ...raw, clockSpeed: "10" })).toThrow("clockSpeed");
    expect(parsed.owner?.kind).toBe("demo");
    expect(parsed.strategies).toHaveLength(1);

    const row = parsed.strategies[0]!;
    expect(row.strategyKind).toBe("trend");
    expect(row.equity).toBe(201_500_000n);
    expect(row.limits).toMatchObject({ maxPositionNotional: 200_000_000n, maxDrawdownBps: 250, heartbeatLedgers: 12 });
    expect(row.usage).toEqual({
      inMarket: 100_000_000n, leverageBps: 33_333, dailyLoss: 1_200_000n, drawdownBps: 60,
    });
    expect(row.pnl).toBe(1_500_000n);
    expect(row.withdrawable).toBe(171_400_000n);
    expect(row.position?.notional).toBe(100_000_000n);
    expect(row.position?.entryPrice).toBe(123_600_000_000_000_000n);
    expect(parsed.feed?.price).toBe(123_600_000_000_000_000n);
    expect(parsed.feed?.scenario).toBe("rally");
    expect(parsed.txs[0]?.hash).toBe(VALID_HASH);
  });

  it("parses negative PnL and decisions with tx hashes and errors", () => {
    const decision = parseDecisionView({
      id: "d-1",
      at: 1797770030,
      mandate: VALID_MANDATE,
      runMode: "live",
      observation: {
        mode: "ReduceOnly",
        equity: "188000000",
        tick: {
          price: "102000000000000000",
          source: "scenario",
          scenario: "crash",
        },
      },
      intent: { kind: "set-mode", to: "ReduceOnly" },
      rationale: "drawdown exceeded cap",
      verdict: { kind: "allowed" },
      outcome: {
        kind: "submitted",
        txHash: VALID_HASH,
        status: "FAILED",
        error: "Contract error #4 ModeForbids",
      },
    });

    expect(decision.equity).toBe(188_000_000n);
    expect(decision.price).toBe(102_000_000_000_000_000n);
    expect(decision.scenario).toBe("crash");
    expect(decision.intentSummary).toBe("set_mode(ReduceOnly)");
    expect(decision.txHash).toBe(VALID_HASH);
    expect(decision.txStatus).toBe("FAILED");
    expect(decision.outcomeError).toContain("ModeForbids");
  });

  it("parses unwind results and rejects malformed wire payloads", () => {
    const unwound = parseUnwindResult({
      tx: {
        at: 1797770100,
        mandateId: VALID_MANDATE,
        label: "unwind (stranger)",
        hash: VALID_HASH,
        status: "SUCCESS",
        explorerUrl: `https://stellar.expert/explorer/testnet/tx/${VALID_HASH}`,
      },
      reason: "HeartbeatLapsed",
      stranger: VALID_OWNER,
      ownerBalanceBefore: "300000000",
      ownerBalanceAfter: "489000000",
      returnedToOwner: "189000000",
      bountyPaid: "1000000",
    });

    expect(unwound.ownerBalanceBefore).toBe(300_000_000n);
    expect(unwound.ownerBalanceAfter).toBe(489_000_000n);
    expect(unwound.returnedToOwner).toBe(189_000_000n);
    expect(unwound.bountyPaid).toBe(1_000_000n);

    expect(() => parsePrice18("0")).toThrow();
    expect(() => parseTokenAmount("12.34")).toThrow();
    expect(() =>
      parseConsoleState({ network: "mainnet", runMode: "live", owner: null, strategies: [], feed: null, txs: [] }),
    ).toThrow();
  });

  it("formats and parses USDC and Price18 values without float drift", () => {
    expect(parseUsdcInputToTokenAmount("20")).toBe(200_000_000n);
    expect(parseUsdcInputToTokenAmount("0.1")).toBe(1_000_000n);
    expect(formatUsdc(parseTokenAmount(200_000_000n), 2)).toBe("20.00 USDC");
    expect(formatSignedUsdc(parseTokenAmount(-12_500_000n), 2)).toBe("-1.25 USDC");
    expect(formatSignedUsdc(parseTokenAmount(5_000_000n), 2)).toBe("+0.50 USDC");
    expect(formatPrice18(parsePrice18("123450000000000000"), 4)).toBe("$0.1234");
  });
});

it("parses shadow hypothetical prices and proxy provenance", () => {
  const decision = parseDecisionView({
    id: "s", at: 1, runMode: "shadow",
    observation: { mode: "Normal", equity: "100", tick: { source: "mainnet", markProxy: "coinbase", price: "125" } },
    intent: { kind: "open", side: "short", notional: "100", margin: "30" }, verdict: { kind: "allowed" }, outcome: { kind: "shadow", hypotheticalFill: "125" },
  });
  expect(decision).toMatchObject({ markProxy: "coinbase", outcomeKind: "shadow", hypotheticalFill: 125n });
});

const TRADE = {
  id: "d-2", at: 1, runMode: "paper",
  observation: { mode: "Normal", equity: "200000000", tick: { source: "live", price: "116300000000000000" } },
  verdict: { kind: "allowed" },
};

it("carries what a trade really filled, in practice and on testnet", () => {
  const filled = { fillPrice: "116400000000000000", fillNotional: "100000000" };
  const fill = { side: "long", notional: 100_000_000n, price: 116_400_000_000_000_000n };

  const bought = { ...TRADE, intent: { kind: "open", side: "long", notional: "100000000", margin: "30000000" } };
  expect(parseDecisionView({ ...bought, outcome: { kind: "simulated", ...filled } }).fill).toEqual(fill);
  const sold = { ...TRADE, intent: { kind: "reduce", side: "long", notional: "all" } };
  const landed = { kind: "submitted", txHash: VALID_HASH, status: "SUCCESS" };
  expect(parseDecisionView({ ...sold, outcome: { ...landed, ...filled } }).fill).toEqual(fill);

  expect(parseDecisionView({ ...sold, outcome: landed })).not.toHaveProperty("fill");
  const switched = { ...TRADE, intent: { kind: "set-mode", to: "Stopped" } };
  expect(parseDecisionView({ ...switched, outcome: { kind: "simulated", fillPrice: filled.fillPrice } }))
    .not.toHaveProperty("fill");
});

it("uses registry names and validates the data requirements for strategy badges", () => {
  const option = { id: "carry", name: "Funding Carry", description: "Collect funding.", needs: { spot: false, perp: true } };
  expect(parseStrategyOption(option)).toEqual(option);
  expect(() => parseStrategyOption({ ...option, needs: { perp: "false" } })).toThrow("Invalid strategy metadata");
});
