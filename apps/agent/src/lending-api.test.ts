import { describe, expect, it, vi } from "vitest";
import {
  BLEND_V2_POOL,
  createEphemeralSigner,
  parseAccountId,
  parseContractId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  txExplorerUrl,
} from "@redline/core";
import { Operation } from "@stellar/stellar-sdk";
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
});
