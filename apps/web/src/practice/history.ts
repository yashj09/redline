import { tokenAmountToNumber, type ConsoleState, type ContractId, type DecisionView } from "../lib/wire";
import { actOf, type Act } from "./acts";

const MAX_SAMPLES = 600;
const MAX_ACTS = 40;

export interface Sample {
  readonly at: number;
  readonly result: number;
}

/** What one practice account has done since it opened. Times are Agent seconds. */
export interface History {
  readonly mandate: ContractId | null;
  readonly openedAt: number;
  readonly now: number;
  readonly samples: readonly Sample[];
  readonly checkIns: readonly number[];
  readonly acts: readonly Act[];
  /** Result at which the Agent brakes. It moves when the owner restarts the Agent after a loss. */
  readonly brakeAt: number;
  /** The owner let it trade again after it locked, so its result counts from there. */
  readonly restarted: boolean;
  readonly locked: boolean;
}

export const EMPTY_HISTORY: History = {
  mandate: null,
  openedAt: 0,
  now: 0,
  samples: [],
  checkIns: [],
  acts: [],
  brakeAt: -0.5,
  restarted: false,
  locked: false,
};

const LEDGER_SECONDS = 5;

function append<T>(list: readonly T[], item: T, max: number): readonly T[] {
  return [...list, item].slice(-max);
}

export function recordState(history: History, state: ConsoleState, mandate: ContractId): History {
  const row = state.strategies.find((candidate) => candidate.mandateId === mandate);
  if (!row) return history;
  const base = history.mandate === mandate ? history : { ...EMPTY_HISTORY, mandate, openedAt: state.now };
  const result = tokenAmountToNumber(row.pnl);
  const checkedInAt = state.now - (row.heartbeat.currentLedger - row.heartbeat.lastLedger) * LEDGER_SECONDS;
  const lastCheckIn = base.checkIns.at(-1) ?? Number.NEGATIVE_INFINITY;
  const lossSince = tokenAmountToNumber(row.usage.dailyLoss);
  const open = row.lifecycle !== "Unwound";

  return {
    ...base,
    now: open ? state.now : base.now,
    samples: open ? append(base.samples, { at: state.now, result }, MAX_SAMPLES) : base.samples,
    checkIns: checkedInAt > lastCheckIn + LEDGER_SECONDS
      ? append(base.checkIns, checkedInAt, MAX_SAMPLES)
      : base.checkIns,
    brakeAt: open && lossSince > 0
      ? result + lossSince - tokenAmountToNumber(row.limits.maxDailyLoss)
      : base.mandate && base.samples.length > 0 ? base.brakeAt : -tokenAmountToNumber(row.limits.maxDailyLoss),
    restarted: base.restarted || (base.locked && row.mode === "Normal"),
    locked: row.mode === "Stopped",
  };
}

export function recordDecision(history: History, decision: DecisionView): History {
  const act = decision.mandate === history.mandate ? actOf(decision) : null;
  if (!act || history.acts.some(({ id }) => id === act.id)) return history;
  return { ...history, acts: append(history.acts, act, MAX_ACTS) };
}
