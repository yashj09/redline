import { describe, expect, it } from "vitest";
import {
  formatXlm,
  parseAdoptPlanResponse,
  parseConsoleState,
  parseDecisionView,
  parseDraftResponse,
  parseExplanationEvent,
  parseRefinancePlan,
  parseTokenAmount,
} from "./wire.js";

const VALID_OWNER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const VALID_MANDATE = "CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW";
const V2_POOL = "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";
const V2_1_POOL = "CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q";
const RECEIVER = "CA7YTCXKAXSJKL6LZFNH3R35EONDH2PO2PJXYCP42OIQM2YSZ52MII6E";
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

describe("web lending wire parsers", () => {
  it("parses ConsoleState strategy rows with lending view and dual health metrics", () => {
    const parsed = parseConsoleState({
      network: "testnet",
      runMode: "live",
      now: 1797770022,
      clockSpeed: 1,
      owner: { address: VALID_OWNER, kind: "demo" },
      strategies: [
        {
          mandateId: VALID_MANDATE,
          strategy: "loan-protection",
          strategyKind: "hedge",
          runMode: "live",
          mode: "Normal",
          lifecycle: "Active",
          unwindable: null,
          equity: "960000000",
          pnl: "0",
          withdrawable: "10000000",
          position: null,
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
          heartbeat: { lastLedger: 100, currentLedger: 102, lapsesAtLedger: 161, sending: true },
          agentRunning: true,
          lending: {
            enabled: true,
            refinancerEnabled: true,
            allowedPools: [
              { id: V2_POOL, name: "TestnetV2" },
              { id: V2_1_POOL, name: "TestnetV2.1" },
            ],
            refinancer: RECEIVER,
            liquidUsdc: "10000000",
            idleSupplies: [
              { pool: V2_POOL, poolName: "TestnetV2", amount: "140000000", supplyAprPct: 12.5 },
            ],
            totalIdleSupplied: "140000000",
            loan: {
              pool: V2_POOL,
              poolName: "TestnetV2",
              collateral: XLM_SAC,
              collateralAmount: "8000000000",
              debt: "550000000",
              cFactor: 9_000_000,
              lFactor: 9_500_000,
              healthFeed: 1.492,
              healthBlend: 5.223,
              borrowAprPct: 27.23,
              triggerHealth: 1.35,
              releaseHealth: 1.5,
              collateralDeltaUsdc: "960000000",
              hedgeShortNotional: "200000000",
            },
          },
        },
      ],
      feed: null,
      txs: [],
    });

    const lending = parsed.strategies[0]!.lending;
    expect(lending.enabled).toBe(true);
    expect(lending.refinancerEnabled).toBe(true);
    expect(lending.totalIdleSupplied).toBe(140_000_000n);
    expect(lending.loan?.healthFeed).toBeCloseTo(1.492, 3);
    expect(lending.loan?.healthBlend).toBeCloseTo(5.223, 3);
    expect(formatXlm(parseTokenAmount("8000000000"), 2)).toBe("800.00 XLM");
  });

  it("parses RefinancePlanView and lending decision summaries", () => {
    const plan = parseRefinancePlan({
      mandateId: VALID_MANDATE,
      fromPool: V2_POOL,
      fromPoolName: "TestnetV2",
      toPool: V2_1_POOL,
      toPoolName: "TestnetV2.1",
      receiver: RECEIVER,
      supportedRoute: true,
      collateralAsset: XLM_SAC,
      collateralAmount: "8000000000",
      debtAmount: "550000000",
      sourceBorrowAprPct: 27.23,
      destBorrowAprPct: 22.19,
      aprDeltaBps: -504,
      destinationCostsMore: false,
      healthFeed: { before: 1.424, after: 1.424 },
      healthBlend: { before: 5.223, after: 5.223 },
      canExecute: true,
    });
    expect(plan.supportedRoute).toBe(true);
    expect(plan.destinationCostsMore).toBe(false);
    expect(plan.aprDeltaBps).toBe(-504);

    const supplyDec = parseDecisionView({
      id: "d-2",
      at: 1_798_000_000,
      mandate: VALID_MANDATE,
      runMode: "live",
      observation: {
        mode: "Normal",
        equity: "200000000",
        tick: { price: "120000000000000000", source: "live" },
      },
      intent: { kind: "supply-idle", pool: V2_POOL, amount: "140000000" },
      rationale: "supply idle margin",
      verdict: { kind: "allowed" },
      outcome: { kind: "skipped" },
    });
    expect(supplyDec.intentSummary).toBe("supply_idle 14.00 USDC");
  });

  it("parses AdoptPlanResponseView, DraftResponseView, and Decision explanations", () => {
    const adoptPlan = parseAdoptPlanResponse({
      mandateId: VALID_MANDATE,
      owner: VALID_OWNER,
      adopter: RECEIVER,
      loans: [
        {
          kind: "adoptable",
          fromPool: V2_POOL,
          fromPoolName: "TestnetV2",
          toPool: V2_1_POOL,
          toPoolName: "TestnetV2.1",
          receiver: RECEIVER,
          collateralAsset: XLM_SAC,
          collateralAmount: "8000000000",
          debtAmount: "550000000",
          debtLimit: "550550000",
          destAvailableUsdc: "100000000000",
          hasLiquidity: true,
          sourceBorrowAprPct: 31.5,
          destBorrowAprPct: 22.1,
          aprDeltaBps: -940,
          destinationCostsMore: false,
          healthFeed: { before: 1.5, after: 1.498 },
          healthBlend: { before: 5.2, after: 5.19 },
          canExecute: true,
        },
        {
          kind: "unsupported",
          pool: V2_1_POOL,
          poolName: "TestnetV2.1",
          reason: "Multiple debt assets are not supported",
        },
      ],
    });
    expect(adoptPlan.loans).toHaveLength(2);
    expect(adoptPlan.loans[0]?.kind).toBe("adoptable");
    expect(adoptPlan.loans[1]?.kind).toBe("unsupported");

    const draft = parseDraftResponse({
      strategyKind: "hedge",
      limits: {
        maxOrderNotional: "600000000",
        maxPositionNotional: "1200000000",
        maxLeverageBps: 30_000,
        expiresInLedgers: 17_280,
        heartbeatLedgers: 12,
        unwindBounty: "1000000",
        maxDailyLoss: "120000000",
        maxDrawdownBps: 1_000,
        includeLending: true,
        includeRefinancer: false,
      },
      deposit: "350000000",
      defaulted: ["heartbeatLedgers"],
      notes: ["Sized for loan protection."],
      provider: "anthropic",
      model: "claude-opus-5-6",
    });
    expect(draft.deposit).toBe(350_000_000n);
    expect(draft.limits.maxOrderNotional).toBe(600_000_000n);

    const expEvent = parseExplanationEvent({
      mandateId: VALID_MANDATE,
      decisionId: "d-2",
      explanation: { text: "Opened a short hedge.", source: "ai" },
    });
    expect(expEvent.explanation).toEqual({ text: "Opened a short hedge.", source: "ai" });

    const decWithExp = parseDecisionView({
      id: "d-3",
      at: 1_798_000_000,
      mandate: VALID_MANDATE,
      runMode: "paper",
      observation: {
        mode: "Normal",
        equity: "200000000",
        tick: { price: "120000000000000000", source: "live" },
      },
      intent: { kind: "hold" },
      rationale: "flat",
      explanation: { text: "Held without trading.", source: "template" },
      verdict: { kind: "allowed" },
      outcome: { kind: "skipped" },
    });
    expect(decWithExp.explanation).toEqual({ text: "Held without trading.", source: "template" });
  });
});
