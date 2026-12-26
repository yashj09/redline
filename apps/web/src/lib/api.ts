import { agentFetch } from "@/lib/transport";
import {
  parseAdoptPlanResponse,
  parseConsoleMeta,
  parseConsoleState,
  parseContractId,
  parseDecisionView,
  parseDraftResponse,
  parseExplanationEvent,
  parseRefinancePlan,
  parseTxRecord,
  parseStrategyOption,
  parseUnwindResult,
  type AdoptPlanResponseView,
  type ConsoleMeta,
  type ConsoleState,
  type ContractId,
  type DecisionView,
  type DraftResponseView,
  type ExplanationEventView,
  type Mode,
  type RefinancePlanView,
  type StrategyRow,
  type TokenAmount,
  type TxRecord,
  type UnwindResult,
} from "./wire";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await agentFetch(url, {
    headers: { "content-type": "application/json", ...init?.headers },
    ...init,
  });
  const text = await res.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON response (${res.status}): ${text.slice(0, 120)}`);
    }
  }
  if (!res.ok) {
    const errObj = json as { error?: string };
    throw new Error(errObj.error ?? `Request failed with HTTP ${res.status}`);
  }
  return json as T;
}

export async function fetchConsoleState(): Promise<ConsoleState> {
  const raw = await requestJson<unknown>("/api/state");
  return parseConsoleState(raw);
}

export async function fetchConsoleMeta(): Promise<ConsoleMeta> {
  const raw = await requestJson<unknown>("/api/meta");
  return parseConsoleMeta(raw);
}

/** Newest first. With `acted`, leaves out the many decisions to do nothing. */
export async function fetchDecisions(
  mandate: ContractId,
  { limit, acted = false }: { readonly limit: number; readonly acted?: boolean },
): Promise<DecisionView[]> {
  const params = new URLSearchParams({ mandate, limit: String(limit), ...(acted ? { acted: "true" } : {}) });
  const raw = await requestJson<unknown[]>(`/api/decisions?${params.toString()}`);
  return raw.map(parseDecisionView);
}

export async function createDemoOwner(): Promise<{
  owner: { address: string; kind: "demo" };
  txs: TxRecord[];
}> {
  const raw = await requestJson<{ owner: { address: string; kind: "demo" }; txs: unknown[] }>(
    "/api/demo/owner",
    { method: "POST", body: "{}" },
  );
  return {
    owner: raw.owner,
    txs: (raw.txs ?? []).map(parseTxRecord),
  };
}

export async function startDemoApi(): Promise<{ mandate: ContractId; state: ConsoleState }> {
  const raw = await requestJson<{ mandateId: unknown; state: unknown }>("/api/demo/start", {
    method: "POST",
    body: "{}",
  });
  return { mandate: parseContractId(raw.mandateId), state: parseConsoleState(raw.state) };
}

export async function connectWalletOwnerApi(address: string): Promise<void> {
  await requestJson("/api/owner/connect", {
    method: "POST",
    body: JSON.stringify({ address }),
  });
}

export interface LimitsPayload {
  readonly maxOrderNotional: string;
  readonly maxPositionNotional: string;
  readonly maxLeverageBps: number;
  readonly expiresInLedgers: number;
  readonly heartbeatLedgers: number;
  readonly unwindBounty: string;
  readonly maxDailyLoss: string;
  readonly maxDrawdownBps: number;
  readonly includeLending?: boolean;
  readonly includeRefinancer?: boolean;
}

export type LimitChangesPayload = Partial<
  Pick<
    LimitsPayload,
    | "maxOrderNotional"
    | "maxPositionNotional"
    | "maxLeverageBps"
    | "maxDailyLoss"
    | "maxDrawdownBps"
    | "expiresInLedgers"
  >
>;

export type OwnerActionPayload =
  | { readonly kind: "deploy"; readonly strategyKind: string; readonly limits: LimitsPayload }
  | { readonly kind: "deposit"; readonly mandateId: ContractId; readonly amount: string }
  | { readonly kind: "withdraw"; readonly mandateId: ContractId; readonly amount: string | "all" }
  | { readonly kind: "set-mode"; readonly mandateId: ContractId; readonly to: Mode }
  | { readonly kind: "set-limits"; readonly mandateId: ContractId; readonly changes: LimitChangesPayload }
  | { readonly kind: "kill"; readonly mandateId: ContractId }
  | { readonly kind: "unwind"; readonly mandateId: ContractId }
  | {
      readonly kind: "open-loan";
      readonly mandateId: ContractId;
      readonly pool: ContractId;
      readonly collateralAmount: string;
      readonly borrowAmount: string;
    }
  | { readonly kind: "close-loan"; readonly mandateId: ContractId; readonly topUp: string }
  | {
      readonly kind: "recall-idle";
      readonly mandateId: ContractId;
      readonly pool: ContractId;
      readonly amount: string | "all";
    }
  | {
      readonly kind: "adopt-loan";
      readonly mandateId: ContractId;
      readonly fromPool: ContractId;
      readonly toPool: ContractId;
      readonly debtLimit: string;
    };

interface RawOwnerActionResponse {
  status: "submitted" | "needs-signature";
  tx?: unknown;
  xdr?: string;
  pendingActionId?: string;
  mandateId?: string;
}

export async function submitOwnerAction(
  action: OwnerActionPayload,
  ownerAddress: string,
): Promise<{ tx: TxRecord; mandateId?: ContractId }> {
  const raw = await requestJson<RawOwnerActionResponse>("/api/owner/actions", {
    method: "POST",
    body: JSON.stringify(action),
  });

  if (raw.status === "submitted" && raw.tx) {
    return {
      tx: parseTxRecord(raw.tx),
      ...(raw.mandateId ? { mandateId: parseContractId(raw.mandateId) } : {}),
    };
  }

  if (raw.status === "needs-signature" && raw.xdr) {
    const { signStellarXdr } = await import("./wallet");
    const signedXdr = await signStellarXdr(raw.xdr, ownerAddress);
    const submitted = await requestJson<{ status: "submitted"; tx: unknown; mandateId?: string }>(
      "/api/owner/submit",
      {
        method: "POST",
        body: JSON.stringify({
          xdr: signedXdr,
          pendingActionId: raw.pendingActionId,
        }),
      },
    );
    return {
      tx: parseTxRecord(submitted.tx),
      ...(submitted.mandateId ? { mandateId: parseContractId(submitted.mandateId) } : {}),
    };
  }

  throw new Error("Unexpected response from /api/owner/actions");
}

/**
 * Ends the account and sends everything in it to the Owner, whatever it is doing and whether or not the Agent is alive.
 * The Owner signs `kill`, then `unwind`, which calls lent money back, closes trades and repays the loan as far as the
 * cash goes. The contract refuses to unwind a locked trade. The account is killed by then, so nothing new can open, and
 * the same call finishes the job once `position.unlocksAt` has passed.
 */
export async function returnEverything(
  { mandateId, lifecycle }: Pick<StrategyRow, "mandateId" | "lifecycle">,
  ownerAddress: string,
): Promise<TxRecord> {
  if (lifecycle === "Active") {
    const { tx } = await submitOwnerAction({ kind: "kill", mandateId }, ownerAddress);
    if (tx.status !== "SUCCESS") return tx;
  }
  return (await submitOwnerAction({ kind: "unwind", mandateId }, ownerAddress)).tx;
}

export async function startAgentApi(mandateId: ContractId): Promise<void> {
  await requestJson("/api/agent/start", {
    method: "POST",
    body: JSON.stringify({ mandateId }),
  });
}

export async function stopAgentApi(mandateId: ContractId): Promise<void> {
  await requestJson("/api/agent/stop", {
    method: "POST",
    body: JSON.stringify({ mandateId }),
  });
}

export async function setHeartbeatApi(sending: boolean, mandateId?: ContractId): Promise<void> {
  await requestJson("/api/agent/heartbeat", {
    method: "POST",
    body: JSON.stringify({ sending, ...(mandateId ? { mandateId } : {}) }),
  });
}

export async function setScenarioApi(name: string | null): Promise<void> {
  await requestJson("/api/scenario", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function forceOpenApi(
  mandateId: ContractId,
  notional: TokenAmount,
): Promise<{ tx: TxRecord; contractErrorCode: number | null }> {
  const raw = await requestJson<{ tx: unknown; contractErrorCode: number | null }>(
    "/api/agent/force-open",
    {
      method: "POST",
      body: JSON.stringify({ mandateId, notional: notional.toString() }),
    },
  );
  return {
    tx: parseTxRecord(raw.tx),
    contractErrorCode: raw.contractErrorCode,
  };
}

export async function unwindAsStrangerApi(mandateId: ContractId): Promise<UnwindResult> {
  const raw = await requestJson<unknown>("/api/unwind/stranger", {
    method: "POST",
    body: JSON.stringify({ mandateId }),
  });
  return parseUnwindResult(raw);
}

export async function fetchStrategies() {
  return (await requestJson<unknown[]>("/api/strategies")).map(parseStrategyOption);
}

export async function setStrategyApi(mandateId: ContractId, strategyKind: string) {
  const result = await requestJson<{ state: unknown }>("/api/agent/strategy", {
    method: "POST", body: JSON.stringify({ mandateId, strategyKind }),
  });
  return parseConsoleState(result.state);
}

export async function fetchRefinancePlan(
  mandateId: ContractId,
  toPool?: ContractId,
): Promise<RefinancePlanView> {
  const params = new URLSearchParams({ mandate: mandateId });
  if (toPool) params.set("toPool", toPool);
  const raw = await requestJson<unknown>(`/api/lending/refinance-plan?${params.toString()}`);
  return parseRefinancePlan(raw);
}

export async function executeRefinanceApi(
  mandateId: ContractId,
  toPool?: ContractId,
  receiver?: ContractId,
): Promise<{ tx: TxRecord; state: ConsoleState }> {
  const raw = await requestJson<{ tx: unknown; state: unknown }>("/api/agent/refinance", {
    method: "POST",
    body: JSON.stringify({
      mandateId,
      ...(toPool ? { toPool } : {}),
      ...(receiver ? { receiver } : {}),
    }),
  });
  return {
    tx: parseTxRecord(raw.tx),
    state: parseConsoleState(raw.state),
  };
}

export async function fetchAdoptPlan(mandateId: ContractId): Promise<AdoptPlanResponseView> {
  const params = new URLSearchParams({ mandate: mandateId });
  const raw = await requestJson<unknown>(`/api/lending/adopt-plan?${params.toString()}`);
  return parseAdoptPlanResponse(raw);
}

export async function draftMandateApi(prompt: string): Promise<DraftResponseView> {
  const raw = await requestJson<unknown>("/api/ai/draft", {
    method: "POST",
    body: JSON.stringify({ prompt }),
  });
  return parseDraftResponse(raw);
}

export async function explainDecisionApi(
  mandateId: ContractId,
  decisionId: string,
): Promise<ExplanationEventView> {
  const raw = await requestJson<unknown>("/api/decisions/explain", {
    method: "POST",
    body: JSON.stringify({ mandateId, decisionId }),
  });
  return parseExplanationEvent(raw);
}
