import type { AccountId, ContractId, Signer } from "@redline/core";
import type { xdr } from "@stellar/stellar-sdk";
import type {
  OwnerAction,
  OwnerActionResult,
  OwnerSignerKind,
  TxRecord,
} from "./types.js";

export interface PreparedOwnerOperation {
  readonly op: xdr.Operation;
  readonly label: string;
  readonly mandateId?: ContractId;
  readonly onConfirmed?: (tx: TxRecord) => Promise<void> | void;
}

export interface PendingOwnerSubmission {
  readonly label: string;
  readonly mandateId?: ContractId;
  readonly onConfirmed?: (tx: TxRecord) => Promise<void> | void;
}

export interface OwnerSignerContext {
  readonly ownerAddress: AccountId;
  readonly prepared: PreparedOwnerOperation;
  readonly demoSigner?: Signer;
  readonly submitWithSigner: (
    signer: Signer,
    op: xdr.Operation,
    label: string,
    mandateId?: ContractId,
  ) => Promise<TxRecord>;
  readonly prepareUnsignedXdr: (owner: AccountId, op: xdr.Operation) => Promise<string>;
  readonly registerPending: (entry: PendingOwnerSubmission) => string;
}

export interface OwnerSignerHandler {
  readonly kind: OwnerSignerKind;
  execute(ctx: OwnerSignerContext): Promise<OwnerActionResult>;
}

export const OWNER_SIGNER_REGISTRY: Readonly<Record<OwnerSignerKind, OwnerSignerHandler>> = {
  demo: {
    kind: "demo",
    async execute(ctx): Promise<OwnerActionResult> {
      if (!ctx.demoSigner) {
        throw new Error("Demo owner signer is not initialized");
      }
      const tx = await ctx.submitWithSigner(
        ctx.demoSigner,
        ctx.prepared.op,
        ctx.prepared.label,
        ctx.prepared.mandateId,
      );
      if (tx.status === "SUCCESS") {
        await ctx.prepared.onConfirmed?.(tx);
      }
      return {
        status: "submitted",
        tx,
        ...(ctx.prepared.mandateId ? { mandateId: ctx.prepared.mandateId } : {}),
      };
    },
  },
  wallet: {
    kind: "wallet",
    async execute(ctx): Promise<OwnerActionResult> {
      const unsignedXdr = await ctx.prepareUnsignedXdr(ctx.ownerAddress, ctx.prepared.op);
      const pendingActionId = ctx.registerPending({
        label: ctx.prepared.label,
        mandateId: ctx.prepared.mandateId,
        onConfirmed: ctx.prepared.onConfirmed,
      });
      return {
        status: "needs-signature",
        xdr: unsignedXdr,
        pendingActionId,
        ...(ctx.prepared.mandateId ? { mandateId: ctx.prepared.mandateId } : {}),
      };
    },
  },
};

export type OwnerActionBuilderMap<TCtx> = {
  readonly [K in OwnerAction["kind"]]?: (
    action: Extract<OwnerAction, { kind: K }>,
    ctx: TCtx,
  ) => Promise<PreparedOwnerOperation> | PreparedOwnerOperation;
};

export async function prepareOwnerAction<TCtx>(
  action: OwnerAction,
  builders: OwnerActionBuilderMap<TCtx>,
  ctx: TCtx,
): Promise<PreparedOwnerOperation> {
  const builder = builders[action.kind] as
    | ((a: OwnerAction, c: TCtx) => Promise<PreparedOwnerOperation> | PreparedOwnerOperation)
    | undefined;
  if (!builder) {
    throw new Error(`No builder registered for OwnerAction kind: ${action.kind}`);
  }
  return builder(action, ctx);
}

export async function dispatchOwnerAction<TCtx>(
  kind: OwnerSignerKind,
  action: OwnerAction,
  builders: OwnerActionBuilderMap<TCtx>,
  buildCtx: TCtx,
  signerCtxBase: Omit<OwnerSignerContext, "prepared">,
): Promise<OwnerActionResult> {
  const prepared = await prepareOwnerAction(action, builders, buildCtx);
  return OWNER_SIGNER_REGISTRY[kind].execute({
    ...signerCtxBase,
    prepared,
  });
}
