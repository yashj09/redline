import { price18ToNumber, tokenAmountToNumber, type ConsoleState, type StrategyRow } from "../lib/wire";

/** Where the practice run is, in the order a visitor can live through it. */
export type Phase =
  | "waiting"
  | "trading"
  | "falling"
  | "closing-only"
  | "locked"
  | "silent"
  | "claimable"
  | "closed";

/** The practice account at one moment, in dollars and Agent seconds. */
export interface Frame {
  readonly at: number;
  readonly held: number;
  readonly equity: number;
  /** Loss since the owner last let the Agent trade. */
  readonly loss: number;
  readonly brake: number;
  readonly fee: number;
  readonly price: number | null;
}

const CRASHES = new Set(["crash", "flash-crash"]);

export function phaseOf(state: ConsoleState, row: StrategyRow): Phase {
  if (row.lifecycle === "Unwound") return "closed";
  if (!row.heartbeat.sending || !row.agentRunning) return row.unwindable ? "claimable" : "silent";
  if (row.mode === "Stopped") return "locked";
  if (row.mode === "ReduceOnly") return "closing-only";
  if (row.usage.inMarket === 0n || row.mode === "Paused") return "waiting";
  return CRASHES.has(state.feed?.scenario ?? "") ? "falling" : "trading";
}

export function frameOf(state: ConsoleState, row: StrategyRow): Frame {
  return {
    at: state.now,
    held: tokenAmountToNumber(row.usage.inMarket),
    equity: tokenAmountToNumber(row.equity),
    loss: tokenAmountToNumber(row.usage.dailyLoss),
    brake: tokenAmountToNumber(row.limits.maxDailyLoss),
    fee: tokenAmountToNumber(row.limits.unwindBounty),
    price: state.feed ? price18ToNumber(state.feed.price) : null,
  };
}
