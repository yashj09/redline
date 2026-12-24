import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  PORTAGE_TESTNET_RECEIVER,
  TESTNET_XLM_SAC,
  blendAvailableLiquidity,
  blendBorrowApr,
  blendSupplyApr,
  classifyWalletBlendPosition,
  type BlendReserve,
} from "./blend.js";
import {
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseStrategyId,
  parseTokenAmount,
  parseUnixSeconds,
  type LoanSnapshot,
  type Mandate,
  type Observation,
  type PriceTick,
  type Venue,
} from "./domain.js";
import {
  buildAdoptPlan,
  buildRefinancePlan,
  computeAdoptDebtLimit,
  evaluateIdlePolicy,
  loanHealth,
  recallForReduce,
  loanHealth7,
  loanNetValueUsdc,
} from "./lending.js";
import {
  MandateClient,
  decodeVenue,
  encodeVenueScVal,
} from "./mandate.js";
import { decimalToPrice18 } from "./prices/decimal.js";
import { MANDATE_ERROR_NAMES, StellarClient } from "./stellar.js";
import { evaluateVerdict } from "./verdict.js";
import { computeEquity } from "./venues/pnl.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const TOKEN = parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU");
const ROUTER = parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const OWNER = parseAccountId(Keypair.random().publicKey());
const AGENT = parseAccountId(Keypair.random().publicKey());

const PERP_VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

function makeMandate(venues: readonly Venue[]): Mandate {
  return {
    id: MANDATE_ID,
    owner: OWNER,
    agent: AGENT,
    token: TOKEN,
    router: ROUTER,
    strategy: parseStrategyId("loan-protection"),
    mode: "Normal",
    lifecycle: "Active",
    lastHeartbeatLedger: parseLedgerSeq(100),
    limits: {
      venues,
      maxOrderNotional: parseTokenAmount(200_000_000n),
      maxPositionNotional: parseTokenAmount(400_000_000n),
      maxLeverageBps: parseBps(50_000),
      expiresAtLedger: parseLedgerSeq(10_000),
      heartbeatLedgers: 60,
      unwindBounty: parseTokenAmount(1_000_000n),
      loss: {
        maxDailyLoss: parseTokenAmount(50_000_000n),
        maxDrawdownBps: parseBps(1_500),
      },
    },
  };
}

function makeTick(price: string, ts = 1_798_000_000): PriceTick {
  const p = decimalToPrice18(price);
  return {
    feedId: FEED,
    price: p,
    bid: p,
    ask: p,
    observedAt: parseUnixSeconds(ts),
    source: "live",
  };
}

const SAMPLE_LOAN: LoanSnapshot = {
  pool: BLEND_V2_POOL,
  collateral: TESTNET_XLM_SAC,
  collateralAmount: parseTokenAmount(8_000_000_000n), // 800 XLM
  debt: parseTokenAmount(550_000_000n), // 55 USDC
  cFactor: 9_000_000, // 0.90
  lFactor: 9_500_000, // 0.95
  observedAt: parseUnixSeconds(1_798_000_000),
};

function makeReserve(
  asset: typeof TOKEN,
  index: number,
  utilTarget: number,
  bSupply: bigint,
  dSupply: bigint,
  irMod: bigint,
  cFactor = 9_500_000,
  lFactor = 9_500_000,
): BlendReserve {
  return {
    asset,
    scalar: 10_000_000n,
    config: {
      index,
      enabled: true,
      c_factor: cFactor,
      l_factor: lFactor,
      util: utilTarget,
      r_base: 5_000,
      r_one: 300_000,
      r_two: 1_000_000,
      r_three: 10_000_000,
    },
    data: {
      b_rate: 1_000_000_000_000n,
      d_rate: 1_000_000_000_000n,
      b_supply: bSupply,
      d_supply: dSupply,
      ir_mod: irMod,
    },
  };
}

describe("lending equity, health math, idle policy, verdict, refinance plan, and ScVal encoding", () => {
  it("computes loan health accurately against a hand-computed example", () => {
    // 800 XLM * $0.12 * 0.90 * 0.95 / 55 = 82.08 / 55 = 1.4923636...
    const feedPrice = decimalToPrice18("0.12");
    const h7 = loanHealth7(SAMPLE_LOAN, feedPrice);
    expect(h7).toBe(14_923_636n);
    expect(loanHealth(SAMPLE_LOAN, feedPrice)).toBeCloseTo(1.4923636, 6);

    // Under Blend mock oracle ($0.42): 800 * 0.42 * 0.90 * 0.95 / 55 = 287.28 / 55 = 5.2232727...
    const blendPrice = decimalToPrice18("0.42");
    expect(loanHealth7(SAMPLE_LOAN, blendPrice)).toBe(52_232_727n);
    expect(loanHealth(SAMPLE_LOAN, blendPrice) / loanHealth(SAMPLE_LOAN, feedPrice)).toBeCloseTo(3.5, 4);
  });

  it("keeps equity unchanged when supplying idle margin and includes loan net value", () => {
    const tick = makeTick("0.12");
    const before = computeEquity(parseTokenAmount(200_000_000n), [], tick);
    const afterSupply = computeEquity(parseTokenAmount(10_000_000n), [], tick, {
      idleSupplies: [{ pool: BLEND_V2_POOL, amount: parseTokenAmount(190_000_000n) }],
    });
    expect(afterSupply).toBe(before);

    // 800 XLM * $0.12 = 96 USDC, debt = 55 USDC => loan net value = +41 USDC
    expect(loanNetValueUsdc(SAMPLE_LOAN, tick.price)).toBe(parseTokenAmount(410_000_000n));
    const withLoan = computeEquity(parseTokenAmount(550_000_000n), [], tick, {
      loan: SAMPLE_LOAN,
    });
    // 55 idle + 41 loan net = 96 USDC (= collateral value)
    expect(withLoan).toBe(parseTokenAmount(960_000_000n));
  });

  it("evaluates pure idle policy with 1 USDC buffer and 1 USDC minimum supply", () => {
    const tick = makeTick("0.12");
    const mandate = makeMandate([PERP_VENUE, { kind: "lending", pool: BLEND_V2_POOL }]);
    const obs: Observation = {
      spot: null,
      perp: null,
      tick,
      positions: [],
      equity: parseTokenAmount(200_000_000n),
      mode: "Normal",
      loan: null,
    };

    // 20 USDC idle -> supplies 19 USDC (keeps 1 USDC buffer)
    const supply = evaluateIdlePolicy(mandate, obs, parseTokenAmount(200_000_000n), { kind: "hold" });
    expect(supply?.intent).toEqual({
      kind: "supply-idle",
      pool: BLEND_V2_POOL,
      amount: parseTokenAmount(190_000_000n),
    });

    // 1.99 USDC idle -> excess 0.99 < 1 USDC minimum -> null (no churn)
    expect(
      evaluateIdlePolicy(mandate, obs, parseTokenAmount(19_900_000n), { kind: "hold" }),
    ).toBeNull();

    // Non-Normal mode -> null
    expect(
      evaluateIdlePolicy(mandate, { ...obs, mode: "ReduceOnly" }, parseTokenAmount(200_000_000n), {
        kind: "hold",
      }),
    ).toBeNull();

    // Non-hold strategy intent -> null
    expect(
      evaluateIdlePolicy(mandate, obs, parseTokenAmount(200_000_000n), {
        kind: "open",
        market: MARKET,
        side: "long",
        notional: parseTokenAmount(50_000_000n),
        margin: parseTokenAmount(20_000_000n),
      }),
    ).toBeNull();

    // No lending venue -> null
    expect(
      evaluateIdlePolicy(makeMandate([PERP_VENUE]), obs, parseTokenAmount(200_000_000n), {
        kind: "hold",
      }),
    ).toBeNull();
  });

  it("evaluates verdict with fundFrom and lending intents", () => {
    const tick = makeTick("0.12");
    const mandate = makeMandate([
      PERP_VENUE,
      { kind: "lending", pool: BLEND_V2_POOL },
      { kind: "lending", pool: BLEND_V2_1_POOL },
      { kind: "refinancer", receiver: PORTAGE_TESTNET_RECEIVER },
    ]);
    const obs: Observation = {
      spot: null,
      perp: null,
      tick,
      positions: [],
      equity: parseTokenAmount(200_000_000n),
      mode: "Normal",
      loan: SAMPLE_LOAN,
    };

    // Liquid balance 1 USDC is insufficient without fundFrom, allowed with fundFrom pool holding 19 USDC.
    const openIntent = {
      kind: "open" as const,
      market: MARKET,
      side: "short" as const,
      notional: parseTokenAmount(100_000_000n),
      margin: parseTokenAmount(30_000_000n),
    };
    const withoutFund = evaluateVerdict(mandate, obs, openIntent, {
      idleBalance: parseTokenAmount(10_000_000n),
      idleSupplies: [{ pool: BLEND_V2_POOL, amount: parseTokenAmount(190_000_000n) }],
    });
    expect(withoutFund.kind).toBe("blocked");

    const withFund = evaluateVerdict(
      mandate,
      obs,
      { ...openIntent, fundFrom: BLEND_V2_POOL },
      {
        idleBalance: parseTokenAmount(10_000_000n),
        idleSupplies: [{ pool: BLEND_V2_POOL, amount: parseTokenAmount(190_000_000n) }],
      },
    );
    expect(withFund).toEqual({ kind: "allowed" });

    // Refinance allowed V2 -> V2.1, blocked for same pool
    expect(
      evaluateVerdict(
        mandate,
        obs,
        { kind: "refinance", toPool: BLEND_V2_1_POOL, receiver: PORTAGE_TESTNET_RECEIVER },
        { idleBalance: parseTokenAmount(10_000_000n), loan: SAMPLE_LOAN },
      ),
    ).toEqual({ kind: "allowed" });

    expect(
      evaluateVerdict(
        mandate,
        obs,
        { kind: "refinance", toPool: BLEND_V2_POOL, receiver: PORTAGE_TESTNET_RECEIVER },
        { idleBalance: parseTokenAmount(10_000_000n), loan: SAMPLE_LOAN },
      ).kind,
    ).toBe("blocked");
  });

  it("builds a refinance plan showing both APRs, both healths, and flags when destination costs more", () => {
    const srcDebt = makeReserve(TOKEN, 3, 7_000_000, 100_000n, 50_000n, 10_000_000n); // 50% util
    const dstDebtMoreExpensive = makeReserve(TOKEN, 3, 7_000_000, 100_000n, 85_000n, 20_000_000n); // 85% util, higher ir_mod
    const dstCollat = makeReserve(TESTNET_XLM_SAC, 0, 5_000_000, 100_000n, 50_000n, 10_000_000n, 8_500_000, 9_000_000);

    expect(blendSupplyApr(srcDebt)).toBeGreaterThan(0n);
    expect(blendBorrowApr(dstDebtMoreExpensive)).toBeGreaterThan(blendBorrowApr(srcDebt));

    const plan = buildRefinancePlan({
      fromPool: BLEND_V2_POOL,
      toPool: BLEND_V2_1_POOL,
      receiver: PORTAGE_TESTNET_RECEIVER,
      loan: SAMPLE_LOAN,
      sourceDebtReserve: srcDebt,
      destDebtReserve: dstDebtMoreExpensive,
      destCollateralReserve: dstCollat,
      feedPrice18: decimalToPrice18("0.12"),
      blendOraclePrice18: decimalToPrice18("0.42"),
    });

    expect(plan.supportedRoute).toBe(true);
    expect(plan.destinationCostsMore).toBe(true);
    expect(plan.aprDeltaBps).toBeGreaterThan(0);
    expect(plan.debtAmount).toBe(SAMPLE_LOAN.debt);
    expect(plan.collateralAmount).toBe(SAMPLE_LOAN.collateralAmount);
    expect(plan.healthFeed.after).toBeLessThan(plan.healthFeed.before);
    expect(plan.healthBlend.before).toBeGreaterThan(plan.healthFeed.before * 3);
  });

  it("encodes Refinancer venue and all new MandateClient calls into Soroban ScVal", () => {
    const encodedVenue = encodeVenueScVal({ kind: "refinancer", receiver: PORTAGE_TESTNET_RECEIVER });
    expect(scValToNative(encodedVenue)).toEqual(["Refinancer", PORTAGE_TESTNET_RECEIVER]);
    expect(decodeVenue(["Refinancer", PORTAGE_TESTNET_RECEIVER])).toEqual({
      kind: "refinancer",
      receiver: PORTAGE_TESTNET_RECEIVER,
    });

    const client = new MandateClient(new StellarClient(), MANDATE_ID);
    const fnName = (op: ReturnType<MandateClient["buildKillOp"]>) => {
      const body = op.body;
      if (body.type !== "invokeHostFunction") throw new Error("not invokeHostFunction");
      const hostFn = body.value.hostFunction;
      if (hostFn.type !== "hostFunctionTypeInvokeContract") {
        throw new Error("not invokeContract");
      }
      return {
        name: hostFn.value.functionName.toString(),
        args: hostFn.value.args.map((a) => scValToNative(a)),
      };
    };

    expect(fnName(client.buildSupplyIdleOp(BLEND_V2_POOL, parseTokenAmount(50_000_000n)))).toEqual({
      name: "supply_idle",
      args: [BLEND_V2_POOL, 50_000_000n],
    });
    expect(fnName(client.buildRecallIdleOp(OWNER, BLEND_V2_POOL, "all")).name).toBe("recall_idle");
    expect(
      fnName(
        client.buildOpenFundedOp(BLEND_V2_POOL, {
          market: MARKET,
          side: "short",
          notional: parseTokenAmount(100_000_000n),
          margin: parseTokenAmount(30_000_000n),
          priceBound: 1n,
          signedPrice: new Uint8Array([1, 2, 3]),
        }),
      ).name,
    ).toBe("open_funded");
    expect(
      fnName(
        client.buildOpenLoanOp(
          BLEND_V2_POOL,
          TESTNET_XLM_SAC,
          parseTokenAmount(8_000_000_000n),
          parseTokenAmount(550_000_000n),
        ),
      ),
    ).toEqual({
      name: "open_loan",
      args: [BLEND_V2_POOL, TESTNET_XLM_SAC, 8_000_000_000n, 550_000_000n],
    });
    expect(fnName(client.buildCloseLoanOp(parseTokenAmount(10_000_000n)))).toEqual({
      name: "close_loan",
      args: [10_000_000n],
    });
    expect(fnName(client.buildRefinanceOp(BLEND_V2_1_POOL, PORTAGE_TESTNET_RECEIVER))).toEqual({
      name: "refinance",
      args: [BLEND_V2_1_POOL, PORTAGE_TESTNET_RECEIVER],
    });
  });

  it("runner executes idle supply through the decision log and funds subsequent opens via fundFrom", async () => {
    const { InMemoryDecisionSink } = await import("./decision-log.js");
    const { Runner } = await import("./runner.js");
    const sink = new InMemoryDecisionSink();
    const mandate = makeMandate([PERP_VENUE, { kind: "lending", pool: BLEND_V2_POOL }]);

    let step = 0;
    const twoStepStrategy = {
      id: parseStrategyId("test-idle-open"),
      name: "Test Idle Open",
      init: () => null,
      decide: () => {
        step += 1;
        if (step === 1) {
          return { state: null, intent: { kind: "hold" as const }, rationale: "flat tick" };
        }
        return {
          state: null,
          intent: {
            kind: "open" as const,
            market: MARKET,
            side: "long" as const,
            notional: parseTokenAmount(100_000_000n),
            margin: parseTokenAmount(30_000_000n),
          },
          rationale: "enter long",
        };
      },
    };

    const runner = new Runner({
      runMode: "paper",
      mandate,
      venue: PERP_VENUE,
      strategy: twoStepStrategy,
      contextSource: { latest: async () => ({ spot: null, perp: null }) },
      initialSimulatedBalance: parseTokenAmount(200_000_000n), // 20 USDC
      decisionSink: sink,
    });

    const now = Math.floor(Date.now() / 1000);
    await runner.processTick(makeTick("0.1200", now));
    // Tick 1: strategy held -> idle policy supplied 19 USDC, keeping 1 USDC buffer, equity unchanged!
    expect(sink.records).toHaveLength(1);
    expect(sink.records[0]?.intent).toEqual({
      kind: "supply-idle",
      pool: BLEND_V2_POOL,
      amount: parseTokenAmount(190_000_000n),
    });
    expect(sink.records[0]?.verdict).toEqual({ kind: "allowed" });
    expect(sink.records[0]?.outcome.kind).toBe("simulated");

    // Tick 2: strategy opens needing 3 USDC margin; liquid balance is 1 USDC -> runner attaches fundFrom!
    await runner.processTick(makeTick("0.1200", now + 5));
    expect(sink.records).toHaveLength(2);
    expect(sink.records[1]?.intent).toMatchObject({
      kind: "open",
      side: "long",
      fundFrom: BLEND_V2_POOL,
    });
    expect(sink.records[1]?.verdict).toEqual({ kind: "allowed" });
    expect(sink.records[1]?.outcome.kind).toBe("simulated");
  });
});

describe("recallForReduce", () => {
  const FEE = parseTokenAmount(100_000n);
  const supply = (amount: bigint) => [{ pool: BLEND_V2_POOL, amount: parseTokenAmount(amount) }];

  it("recalls the liquid buffer only when the exec fee is not covered", () => {
    expect(recallForReduce(parseTokenAmount(0n), supply(42_480_000n), FEE)?.intent).toEqual({
      kind: "recall-idle", pool: BLEND_V2_POOL, amount: 10_000_000n,
    });
    expect(recallForReduce(parseTokenAmount(0n), supply(5_000_000n), FEE)?.intent.amount).toBe(5_000_000n);
    expect(recallForReduce(FEE, supply(42_480_000n), FEE)).toBeNull();
    expect(recallForReduce(parseTokenAmount(0n), [], FEE)).toBeNull();
  });
});

describe("adopt-loan plan, wallet loan classification, and ScVal encoding", () => {
  const EURC = parseContractId("CC7SOTBVUZE2JA65MEHBTIQNSNX52YZFRFDUAUTICHRC4GTWWQGA7E4W");
  const ADOPTER = parseContractId("CCJN74YBZSM463JSQCEXBP4Q4VTAMHG3PRDQTV5FNHO5W67UT347PCVV");

  it("computes debtLimit as debt + max(debt / 1000, 0.01 USDC)", () => {
    // 50 USDC -> 50 / 1000 = 0.05 USDC > 0.01 USDC
    expect(computeAdoptDebtLimit(parseTokenAmount(500_000_000n))).toBe(parseTokenAmount(500_500_000n));
    // 5 USDC -> 5 / 1000 = 0.005 USDC < 0.01 USDC -> uses 0.01 USDC floor
    expect(computeAdoptDebtLimit(parseTokenAmount(50_000_000n))).toBe(parseTokenAmount(50_100_000n));
  });

  it("classifies adoptable and unsupported wallet Blend positions as a discriminated union", () => {
    const reserveList = [TESTNET_XLM_SAC, TOKEN, EURC] as const;
    const xlmRes = makeReserve(TESTNET_XLM_SAC, 0, 5_000_000, 100_000n, 50_000n, 10_000_000n, 9_000_000, 9_500_000);
    const usdcRes = makeReserve(TOKEN, 1, 7_000_000, 100_000n, 50_000n, 10_000_000n, 9_500_000, 9_500_000);
    const eurcRes = makeReserve(EURC, 2, 7_000_000, 100_000n, 50_000n, 10_000_000n);
    const reservesByAsset = new Map([
      [TESTNET_XLM_SAC, xlmRes],
      [TOKEN, usdcRes],
      [EURC, eurcRes],
    ]);
    const observedAt = parseUnixSeconds(1_798_000_000);

    // Supply-only position is not a loan -> null
    expect(
      classifyWalletBlendPosition({
        pool: BLEND_V2_POOL,
        positions: { supply: { 1: 500_000_000n }, collateral: {}, liabilities: {} },
        reserveList,
        usdc: TOKEN,
        reservesByAsset,
        observedAt,
      }),
    ).toBeNull();

    // Standard single XLM collateral + single USDC debt (with unrelated supply) -> adoptable
    const adoptable = classifyWalletBlendPosition({
      pool: BLEND_V2_POOL,
      positions: {
        supply: { 1: 100_000_000n },
        collateral: { 0: 8_000_000_000n },
        liabilities: { 1: 550_000_000n },
      },
      reserveList,
      usdc: TOKEN,
      reservesByAsset,
      observedAt,
    });
    expect(adoptable?.kind).toBe("adoptable");
    if (adoptable?.kind === "adoptable") {
      expect(adoptable.loan.pool).toBe(BLEND_V2_POOL);
      expect(adoptable.loan.collateral).toBe(TESTNET_XLM_SAC);
      expect(adoptable.loan.collateralAmount).toBe(parseTokenAmount(8_000_000_000n));
      expect(adoptable.loan.debt).toBe(parseTokenAmount(550_000_000n));
    }

    // Two debts -> unsupported
    const twoDebts = classifyWalletBlendPosition({
      pool: BLEND_V2_POOL,
      positions: { supply: {}, collateral: { 0: 8_000_000_000n }, liabilities: { 1: 500_000_000n, 2: 100_000_000n } },
      reserveList,
      usdc: TOKEN,
      reservesByAsset,
      observedAt,
    });
    expect(twoDebts).toEqual({
      kind: "unsupported",
      pool: BLEND_V2_POOL,
      reason: "Loans with multiple debt assets cannot be adopted",
    });

    // Two collaterals -> unsupported
    const twoCollats = classifyWalletBlendPosition({
      pool: BLEND_V2_POOL,
      positions: { supply: {}, collateral: { 0: 8_000_000_000n, 2: 100_000_000n }, liabilities: { 1: 500_000_000n } },
      reserveList,
      usdc: TOKEN,
      reservesByAsset,
      observedAt,
    });
    expect(twoCollats?.kind).toBe("unsupported");

    // Non-USDC debt -> unsupported
    const nonUsdcDebt = classifyWalletBlendPosition({
      pool: BLEND_V2_POOL,
      positions: { supply: {}, collateral: { 0: 8_000_000_000n }, liabilities: { 2: 500_000_000n } },
      reserveList,
      usdc: TOKEN,
      reservesByAsset,
      observedAt,
    });
    expect(nonUsdcDebt?.kind).toBe("unsupported");

    // USDC collateral -> unsupported
    const usdcCollat = classifyWalletBlendPosition({
      pool: BLEND_V2_POOL,
      positions: { supply: {}, collateral: { 1: 8_000_000_000n }, liabilities: { 1: 500_000_000n } },
      reserveList,
      usdc: TOKEN,
      reservesByAsset,
      observedAt,
    });
    expect(usdcCollat?.kind).toBe("unsupported");

    // Collateral without debt -> unsupported
    const noDebt = classifyWalletBlendPosition({
      pool: BLEND_V2_POOL,
      positions: { supply: {}, collateral: { 0: 8_000_000_000n }, liabilities: {} },
      reserveList,
      usdc: TOKEN,
      reservesByAsset,
      observedAt,
    });
    expect(noDebt?.kind).toBe("unsupported");
  });

  it("builds a pure adopt plan with target pool selection, after-health on debtLimit, and liquidity check", () => {
    const srcDebt = makeReserve(TOKEN, 1, 7_000_000, 100_000_000_000n, 50_000_000_000n, 10_000_000n);
    const dstDebt = makeReserve(TOKEN, 1, 7_000_000, 100_000_000_000n, 85_000_000_000n, 20_000_000n);
    const dstCollat = makeReserve(TESTNET_XLM_SAC, 0, 5_000_000, 100_000_000_000n, 50_000_000_000n, 10_000_000n, 9_000_000, 9_500_000);

    const available = blendAvailableLiquidity(dstDebt, parseTokenAmount(50_000_000_000n));
    expect(available).toBeGreaterThan(0n);

    const plan = buildAdoptPlan({
      loan: SAMPLE_LOAN,
      sourceDebtReserve: srcDebt,
      destDebtReserve: dstDebt,
      destCollateralReserve: dstCollat,
      destAvailableUsdc: available,
      feedPrice18: decimalToPrice18("0.12"),
      blendOraclePrice18: decimalToPrice18("0.42"),
    });

    expect(plan.fromPool).toBe(BLEND_V2_POOL);
    expect(plan.toPool).toBe(BLEND_V2_1_POOL);
    expect(plan.debtLimit).toBe(parseTokenAmount(550_550_000n));
    expect(plan.destinationCostsMore).toBe(true);
    expect(plan.hasLiquidity).toBe(true);
    expect(plan.canExecute).toBe(true);
    // Health after uses debtLimit (slightly higher than debt), so after < before when factors match.
    expect(plan.healthFeed.after).toBeLessThan(plan.healthFeed.before);
    expect(plan.healthBlend.after).toBeLessThan(plan.healthBlend.before);

    // Reverse direction (V2.1 -> V2) picks V2 automatically.
    const reversePlan = buildAdoptPlan({
      loan: { ...SAMPLE_LOAN, pool: BLEND_V2_1_POOL },
      sourceDebtReserve: dstDebt,
      destDebtReserve: srcDebt,
      destCollateralReserve: dstCollat,
      destAvailableUsdc: parseTokenAmount(10_000_000_000n),
      feedPrice18: decimalToPrice18("0.12"),
      blendOraclePrice18: decimalToPrice18("0.42"),
    });
    expect(reversePlan.toPool).toBe(BLEND_V2_POOL);
    expect(reversePlan.destinationCostsMore).toBe(false);
    expect(reversePlan.canExecute).toBe(true);

    // Insufficient destination liquidity disables execution.
    const illiquid = buildAdoptPlan({
      loan: SAMPLE_LOAN,
      sourceDebtReserve: srcDebt,
      destDebtReserve: dstDebt,
      destCollateralReserve: dstCollat,
      destAvailableUsdc: parseTokenAmount(100_000_000n),
      feedPrice18: decimalToPrice18("0.12"),
      blendOraclePrice18: decimalToPrice18("0.42"),
    });
    expect(illiquid.hasLiquidity).toBe(false);
    expect(illiquid.canExecute).toBe(false);
    expect(illiquid.reason).toContain("liquidity");
  });

  it("encodes adopt_loan op and includes error names 19 and 20", () => {
    expect(MANDATE_ERROR_NAMES[19]).toBe("UnsupportedLoan");
    expect(MANDATE_ERROR_NAMES[20]).toBe("DebtAboveLimit");

    const client = new MandateClient(new StellarClient(), MANDATE_ID);
    const op = client.buildAdoptLoanOp(
      BLEND_V2_POOL,
      BLEND_V2_1_POOL,
      ADOPTER,
      parseTokenAmount(550_550_000n),
    );
    const body = op.body;
    if (body.type !== "invokeHostFunction") throw new Error("not invokeHostFunction");
    const hostFn = body.value.hostFunction;
    if (hostFn.type !== "hostFunctionTypeInvokeContract") throw new Error("not invokeContract");
    expect(hostFn.value.functionName.toString()).toBe("adopt_loan");
    expect(hostFn.value.args.map((a) => scValToNative(a))).toEqual([
      BLEND_V2_POOL,
      BLEND_V2_1_POOL,
      ADOPTER,
      550_550_000n,
    ]);
  });
});
