import { useState } from "react";
import {
  connectWalletOwnerApi,
  createDemoOwner,
  executeRefinanceApi,
  explainDecisionApi,
  fetchConsoleState,
  forceOpenApi,
  setHeartbeatApi,
  setScenarioApi,
  setStrategyApi,
  startAgentApi,
  stopAgentApi,
  submitOwnerAction,
  unwindAsStrangerApi,
  type LimitsPayload,
  type OwnerActionPayload,
} from "@/lib/api";
import type { ContractId, Mode, TxRecord, UnwindResult } from "@/lib/wire";
import { errorText, type ConsoleData } from "./use-console";

export interface NewAccount {
  readonly limits: LimitsPayload;
  readonly deposit: string | null;
  readonly strategyKind: string;
}

export interface ForcedTrade {
  readonly tx: TxRecord;
  readonly contractErrorCode: number | null;
}

/** Every action the console offers. One runs at a time, and a failure shows its message. */
export function useActions({ state, selected, setState, select, refreshMeta, applyExplanation }: ConsoleData) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forced, setForced] = useState<ForcedTrade | null>(null);
  const [unwound, setUnwound] = useState<UnwindResult | null>(null);
  const [refinanceTx, setRefinanceTx] = useState<TxRecord | null>(null);
  const [adoptTx, setAdoptTx] = useState<TxRecord | null>(null);

  const run = async (label: string, work: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    setBusy(label);
    try {
      await work();
      setState(await fetchConsoleState());
      refreshMeta();
      return true;
    } catch (failure) {
      setError(errorText(failure));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const account = (): ContractId => {
    if (!selected) throw new Error("Create an account first.");
    return selected.mandateId;
  };

  const asOwner = async (action: OwnerActionPayload, failure: string) => {
    if (!state?.owner) throw new Error("Connect an owner first.");
    const result = await submitOwnerAction(action, state.owner.address);
    if (action.kind === "adopt-loan") setAdoptTx(result.tx);
    if (result.tx.status !== "SUCCESS") throw new Error(result.tx.error ?? failure);
    return result;
  };

  const create = async ({ limits, deposit, strategyKind }: NewAccount): Promise<ContractId> => {
    const { mandateId } = await asOwner({ kind: "deploy", strategyKind, limits }, "The contract was not deployed");
    if (!mandateId) throw new Error("The contract was not deployed");
    select(mandateId);
    if (deposit) await asOwner({ kind: "deposit", mandateId, amount: deposit }, "The deposit failed");
    return mandateId;
  };

  const setMode = (mandateId: ContractId, to: Mode) =>
    asOwner({ kind: "set-mode", mandateId, to }, `Could not switch to ${to}`);

  return {
    busy,
    error,
    forced,
    unwound,
    refinanceTx,
    adoptTx,
    dismissError: () => setError(null),

    demoOwner: () => run("demo-owner", createDemoOwner),
    connectWallet: () =>
      run("wallet", async () => {
        const { connectStellarWallet } = await import("@/lib/wallet");
        await connectWalletOwnerApi(await connectStellarWallet());
      }),
    createAccount: (account: NewAccount) => run("create", () => create(account)),
    /** Practice only. The script climbs again, so a strategy that follows the price has something to buy. */
    createAndStart: (account: NewAccount) =>
      run("create", async () => {
        const mandateId = await create(account);
        await setMode(mandateId, "Normal");
        await startAgentApi(mandateId);
        await setScenarioApi("lift");
      }),
    deposit: (amount: string) =>
      run("deposit", () => asOwner({ kind: "deposit", mandateId: account(), amount }, "The deposit failed")),
    arm: () => run("arm", () => setMode(account(), "Normal")),
    lock: () => run("lock", () => setMode(account(), "Stopped")),
    startAgent: () => run("agent", () => startAgentApi(account())),
    stopAgent: () => run("agent", () => stopAgentApi(account())),
    changeStrategy: (kind: string) => run("strategy", () => setStrategyApi(account(), kind)),
    scenario: (name: string | null) => run(`scenario-${name}`, () => setScenarioApi(name)),
    forceTrade: () => run("force", async () => setForced(await forceOpenApi(account()))),
    checkIns: (sending: boolean) => run("check-ins", () => setHeartbeatApi(sending, account())),
    unwind: () => run("unwind", async () => setUnwound(await unwindAsStrangerApi(account()))),

    recallIdle: (pool: ContractId) =>
      run(`recall-${pool}`, () =>
        asOwner({ kind: "recall-idle", mandateId: account(), pool, amount: "all" }, "The recall failed"),
      ),
    openLoan: (pool: ContractId, collateralAmount: string, borrowAmount: string) =>
      run("open-loan", () =>
        asOwner(
          { kind: "open-loan", mandateId: account(), pool, collateralAmount, borrowAmount },
          "The loan was not opened",
        ),
      ),
    closeLoan: (topUp: string) =>
      run("close-loan", () => asOwner({ kind: "close-loan", mandateId: account(), topUp }, "The loan was not closed")),
    adoptLoan: (fromPool: ContractId, toPool: ContractId, debtLimit: string) =>
      run("adopt-loan", () =>
        asOwner({ kind: "adopt-loan", mandateId: account(), fromPool, toPool, debtLimit }, "The loan was not moved"),
      ),
    refinance: (toPool: ContractId, receiver: ContractId) =>
      run("refinance", async () => setRefinanceTx((await executeRefinanceApi(account(), toPool, receiver)).tx)),
    explain: (mandateId: ContractId, decisionId: string) =>
      run(`explain-${decisionId}`, async () => applyExplanation(await explainDecisionApi(mandateId, decisionId))),
  };
}

export type ConsoleActions = ReturnType<typeof useActions>;
