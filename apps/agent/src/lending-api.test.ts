import { describe, expect, it, vi } from "vitest";
import {
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  TESTNET_XLM_SAC,
  adjustRiskStateForCashFlow,
  computeEquity,
  createEphemeralSigner,
  decimalToPrice18,
  evaluateRisk,
  initRiskState,
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  txExplorerUrl,
  type LoanSnapshot,
  type PriceTick,
} from "@redline/core";
import { Operation } from "@stellar/stellar-sdk";
import { computeAdoptCashFlow } from "./engine.js";
import { dispatchOwnerAction, type OwnerActionBuilderMap } from "./owner-signer.js";
import type { OwnerAction, TxRecord } from "./types.js";

const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const SAMPLE_HASH = parseTxHash("b".repeat(64));

function makeTx(label: string): TxRecord {
  return {
    at: parseUnixSeconds(1_798_000_000),
    mandateId: MANDATE_ID,
    label,
    hash: SAMPLE_HASH,
    status: "SUCCESS",
    explorerUrl: txExplorerUrl(SAMPLE_HASH),
  };
}

describe("lending OwnerActions through OwnerSigner registry", () => {
  const dummyOp = Operation.bumpSequence({ bumpTo: "1" });

  it("dispatches open-loan, close-loan, and recall-idle through demo and wallet signers", async () => {
    const demoSigner = createEphemeralSigner();
    const walletAddress = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
    const onConfirmed = vi.fn();

    const builders: OwnerActionBuilderMap<void> = {
      "open-loan": (a) => ({
        op: dummyOp,
        label: `open_loan ${a.collateralAmount}`,
        mandateId: a.mandateId,
        onConfirmed,
      }),
      "close-loan": (a) => ({
        op: dummyOp,
        label: `close_loan ${a.topUp}`,
        mandateId: a.mandateId,
        onConfirmed,
      }),
      "recall-idle": (a) => ({
        op: dummyOp,
        label: `recall_idle ${a.amount}`,
        mandateId: a.mandateId,
        onConfirmed,
      }),
    };

    const actions: OwnerAction[] = [
      {
        kind: "open-loan",
        mandateId: MANDATE_ID,
        pool: BLEND_V2_POOL,
        collateralAmount: parseTokenAmount(8_000_000_000n),
        borrowAmount: parseTokenAmount(550_000_000n),
      },
      {
        kind: "close-loan",
        mandateId: MANDATE_ID,
        topUp: parseTokenAmount(50_000_000n),
      },
      {
        kind: "recall-idle",
        mandateId: MANDATE_ID,
        pool: BLEND_V2_POOL,
        amount: "all",
      },
    ];

    for (const action of actions) {
      const submitWithSigner = vi.fn(async (_s, _op, label) => makeTx(label));
      const demoRes = await dispatchOwnerAction("demo", action, builders, undefined, {
        ownerAddress: demoSigner.address,
        demoSigner,
        submitWithSigner,
        prepareUnsignedXdr: vi.fn(async () => ""),
        registerPending: vi.fn(() => ""),
      });
      expect(demoRes.status).toBe("submitted");
      expect(submitWithSigner).toHaveBeenCalledTimes(1);

      const prepareUnsignedXdr = vi.fn(async () => "UNSIGNED_LENDING_XDR");
      const walletRes = await dispatchOwnerAction("wallet", action, builders, undefined, {
        ownerAddress: walletAddress,
        submitWithSigner: vi.fn(async () => makeTx("unused")),
        prepareUnsignedXdr,
        registerPending: vi.fn(() => `pending-${action.kind}`),
      });
      expect(walletRes).toEqual({
        status: "needs-signature",
        xdr: "UNSIGNED_LENDING_XDR",
        pendingActionId: `pending-${action.kind}`,
        mandateId: MANDATE_ID,
      });
    }
    expect(onConfirmed).toHaveBeenCalledTimes(3);
  });

  it("dispatches adopt-loan through both demo and wallet signers", async () => {
    const demoSigner = createEphemeralSigner();
    const walletAddress = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
    const onConfirmed = vi.fn();

    const builders: OwnerActionBuilderMap<void> = {
      "adopt-loan": (a) => ({
        op: dummyOp,
        label: `adopt_loan ${a.fromPool}->${a.toPool} limit=${a.debtLimit}`,
        mandateId: a.mandateId,
        onConfirmed,
      }),
    };

    const action: OwnerAction = {
      kind: "adopt-loan",
      mandateId: MANDATE_ID,
      fromPool: BLEND_V2_POOL,
      toPool: BLEND_V2_1_POOL,
      debtLimit: parseTokenAmount(550_550_000n),
    };

    const submitWithSigner = vi.fn(async (_s, _op, label) => makeTx(label));
    const demoRes = await dispatchOwnerAction("demo", action, builders, undefined, {
      ownerAddress: demoSigner.address,
      demoSigner,
      submitWithSigner,
      prepareUnsignedXdr: vi.fn(async () => ""),
      registerPending: vi.fn(() => ""),
    });
    expect(demoRes.status).toBe("submitted");
    expect(submitWithSigner).toHaveBeenCalledTimes(1);
    expect(onConfirmed).toHaveBeenCalledTimes(1);

    const prepareUnsignedXdr = vi.fn(async () => "UNSIGNED_ADOPT_XDR");
    const walletRes = await dispatchOwnerAction("wallet", action, builders, undefined, {
      ownerAddress: walletAddress,
      submitWithSigner: vi.fn(async () => makeTx("unused")),
      prepareUnsignedXdr,
      registerPending: vi.fn(() => "pending-adopt-loan"),
    });
    expect(walletRes).toEqual({
      status: "needs-signature",
      xdr: "UNSIGNED_ADOPT_XDR",
      pendingActionId: "pending-adopt-loan",
      mandateId: MANDATE_ID,
    });
  });

  it("accounts for adopt-loan as an owner cash flow so adoption never trips loss limits", () => {
    const price = decimalToPrice18("0.12");
    const tick: PriceTick = {
      feedId: parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a"),
      price,
      bid: price,
      ask: price,
      observedAt: parseUnixSeconds(1_798_000_000),
      source: "live",
    };

    const beforeIdle = parseTokenAmount(200_000_000n); // 20 USDC
    const beforeEquity = computeEquity(beforeIdle, [], tick);
    const risk0 = initRiskState(beforeEquity, tick.observedAt);

    // Adopt a loan: 800 XLM ($96) collateral, 55.055 USDC debtLimit, 0.055 USDC surplus swept into Mandate
    const adoptedLoan: LoanSnapshot = {
      pool: BLEND_V2_1_POOL,
      collateral: TESTNET_XLM_SAC,
      collateralAmount: parseTokenAmount(8_000_000_000n),
      debt: parseTokenAmount(550_550_000n),
      cFactor: 9_000_000,
      lFactor: 9_500_000,
      observedAt: tick.observedAt,
    };
    const surplus = parseTokenAmount(550_000n);
    const afterIdle = parseTokenAmount(beforeIdle + surplus);
    const afterEquity = computeEquity(afterIdle, [], tick, { loan: adoptedLoan });

    const cashFlow = computeAdoptCashFlow(adoptedLoan, surplus, price);
    // 96 - 55 = 41 USDC net value
    expect(cashFlow).toBe(parseTokenAmount(410_000_000n));
    expect(beforeEquity + cashFlow).toBe(afterEquity);

    const adjustedRisk = adjustRiskStateForCashFlow(risk0, beforeEquity, cashFlow);
    const evaluated = evaluateRisk(
      adjustedRisk,
      {
        spot: null,
        perp: null,
        tick,
        positions: [],
        equity: afterEquity,
        mode: "Normal",
        loan: adoptedLoan,
      },
      {
        venues: [{ kind: "lending", pool: BLEND_V2_1_POOL }],
        maxOrderNotional: parseTokenAmount(100_000_000n),
        maxPositionNotional: parseTokenAmount(200_000_000n),
        maxLeverageBps: parseBps(50_000),
        expiresAtLedger: 100_000 as never,
        heartbeatLedgers: 12,
        unwindBounty: parseTokenAmount(1_000_000n),
        loss: {
          maxDailyLoss: parseTokenAmount(5_000_000n),
          maxDrawdownBps: parseBps(250),
        },
      },
      tick.observedAt,
    );
    expect(evaluated.hits).toEqual([]);
    expect(evaluated.requiredMode).toBe("Normal");
  });
});
