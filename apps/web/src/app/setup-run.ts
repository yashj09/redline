import type { ContractId, StrategyRow } from "../lib/wire";
import type { Draft } from "./rules";

export const SETUP_STEPS = ["deploy", "deposit", "allow", "start"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Setting up is four separate transactions, so it can stop halfway and go on later. */
export interface SetupRun {
  readonly draft: Draft;
  /** Agents that were there before. Anything new is this one, even if the reply that named it was lost. */
  readonly before: readonly ContractId[];
  readonly mandateId: ContractId | null;
  readonly done: readonly SetupStep[];
  readonly step: SetupStep | null;
  readonly failure: string | null;
}

export function newRun(draft: Draft, rows: readonly StrategyRow[]): SetupRun {
  return { draft, before: rows.map(({ mandateId }) => mandateId), mandateId: null, done: [], step: null, failure: null };
}

/**
 * Compares the run with the agents that exist now, and finds the first step still to do. A step counts as done when
 * its reply arrived or when its effect is there, so going on after a failure never repeats one that landed.
 */
export function nextStep(run: SetupRun, rows: readonly StrategyRow[]): Pick<SetupRun, "mandateId" | "done" | "step"> {
  const row = rows.find(({ mandateId }) =>
    run.mandateId ? mandateId === run.mandateId : !run.before.includes(mandateId));
  const landed: Readonly<Record<SetupStep, boolean>> = {
    deploy: row !== undefined,
    deposit: run.draft.deposit === 0 || (row !== undefined && (row.equity > 0n || row.position !== null)),
    allow: row?.mode === "Normal",
    start: row?.agentRunning ?? false,
  };
  const done = SETUP_STEPS.filter((step) => run.done.includes(step) || landed[step]);
  return {
    mandateId: row?.mandateId ?? run.mandateId,
    done,
    step: SETUP_STEPS.find((step) => !done.includes(step)) ?? null,
  };
}
