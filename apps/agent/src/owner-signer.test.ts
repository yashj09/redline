import { describe, expect, it, vi } from "vitest";
import {
  createEphemeralSigner,
  parseAccountId,
  parseBps,
  parseContractId,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  txExplorerUrl,
} from "@redline/core";
import { Operation } from "@stellar/stellar-sdk";
import {
  OWNER_SIGNER_REGISTRY,
  dispatchOwnerAction,
  type OwnerActionBuilderMap,
} from "./owner-signer.js";
import type { OwnerAction, TxRecord } from "./types.js";

const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const SAMPLE_HASH = parseTxHash("a".repeat(64));

function makeTx(label: string, status: "SUCCESS" | "FAILED" = "SUCCESS"): TxRecord {
  return {
    at: parseUnixSeconds(1_797_770_000),
    mandateId: MANDATE_ID,
    label,
    hash: SAMPLE_HASH,
    status,
    explorerUrl: txExplorerUrl(SAMPLE_HASH),
  };
}

describe("OwnerAction -> OwnerSigner registry dispatch", () => {
  const dummyOp = Operation.bumpSequence({ bumpTo: "1" });

  it("dispatches demo owner actions through submitWithSigner and invokes onConfirmed on SUCCESS", async () => {
    const demoSigner = createEphemeralSigner();
    const onConfirmed = vi.fn();
    const builders: OwnerActionBuilderMap<void> = {
      deploy: () => ({ op: dummyOp, label: "deploy", mandateId: MANDATE_ID, onConfirmed }),
      deposit: () => ({ op: dummyOp, label: "deposit", mandateId: MANDATE_ID, onConfirmed }),
      "set-mode": (a) => ({
        op: dummyOp,
        label: `set_mode(${a.to})`,
        mandateId: a.mandateId,
        onConfirmed,
      }),
      kill: (a) => ({ op: dummyOp, label: "kill", mandateId: a.mandateId, onConfirmed }),
    };

    const submitWithSigner = vi.fn(async (_s, _op, label) => makeTx(label, "SUCCESS"));
    const prepareUnsignedXdr = vi.fn(async () => "UNSIGNED_XDR");
    const registerPending = vi.fn(() => "pending-1");

    const action: OwnerAction = { kind: "set-mode", mandateId: MANDATE_ID, to: "Normal" };
    const result = await dispatchOwnerAction("demo", action, builders, undefined, {
      ownerAddress: demoSigner.address,
      demoSigner,
      submitWithSigner,
      prepareUnsignedXdr,
      registerPending,
    });

    expect(result.status).toBe("submitted");
    if (result.status === "submitted") {
      expect(result.tx.label).toBe("set_mode(Normal)");
      expect(result.mandateId).toBe(MANDATE_ID);
    }
    expect(submitWithSigner).toHaveBeenCalledTimes(1);
    expect(prepareUnsignedXdr).not.toHaveBeenCalled();
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  it("dispatches wallet owner actions through prepareUnsignedXdr and registers pending submission", async () => {
    const ownerAddress = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
    const onConfirmed = vi.fn();
    const builders: OwnerActionBuilderMap<void> = {
      deploy: () => ({ op: dummyOp, label: "deploy", mandateId: MANDATE_ID, onConfirmed }),
      deposit: (a) => ({ op: dummyOp, label: `deposit ${a.amount}`, mandateId: a.mandateId, onConfirmed }),
      "set-mode": (a) => ({ op: dummyOp, label: `set_mode(${a.to})`, mandateId: a.mandateId }),
      kill: (a) => ({ op: dummyOp, label: "kill", mandateId: a.mandateId }),
    };

    const submitWithSigner = vi.fn(async () => makeTx("unexpected"));
    const prepareUnsignedXdr = vi.fn(async () => "AAAA_UNSIGNED_XDR_TEST");
    const registerPending = vi.fn(() => "pending-42");

    const action: OwnerAction = {
      kind: "deploy",
      strategy: parseStrategyId("trend-follower"),
      limits: {
        maxOrderNotional: parseTokenAmount(100_000_000n),
        maxPositionNotional: parseTokenAmount(200_000_000n),
        maxLeverageBps: parseBps(50_000),
        expiresInLedgers: 17_280,
        heartbeatLedgers: 12,
        unwindBounty: parseTokenAmount(1_000_000n),
        maxDailyLoss: parseTokenAmount(10_000_000n),
        maxDrawdownBps: parseBps(500),
      },
    };

    const result = await dispatchOwnerAction("wallet", action, builders, undefined, {
      ownerAddress,
      submitWithSigner,
      prepareUnsignedXdr,
      registerPending,
    });

    expect(result).toEqual({
      status: "needs-signature",
      xdr: "AAAA_UNSIGNED_XDR_TEST",
      pendingActionId: "pending-42",
      mandateId: MANDATE_ID,
    });
    expect(prepareUnsignedXdr).toHaveBeenCalledWith(ownerAddress, dummyOp);
    expect(registerPending).toHaveBeenCalledTimes(1);
    expect(submitWithSigner).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("does not invoke onConfirmed when demo submission fails on-chain", async () => {
    const demoSigner = createEphemeralSigner();
    const onConfirmed = vi.fn();
    const result = await OWNER_SIGNER_REGISTRY.demo.execute({
      ownerAddress: demoSigner.address,
      demoSigner,
      prepared: { op: dummyOp, label: "kill", mandateId: MANDATE_ID, onConfirmed },
      submitWithSigner: async () => makeTx("kill", "FAILED"),
      prepareUnsignedXdr: async () => "",
      registerPending: () => "",
    });
    expect(result.status).toBe("submitted");
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});
