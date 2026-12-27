import type { DecisionView, Side } from "../lib/wire";

/** Money in the market on one side, and the average price it went in at. */
export interface Holding {
  readonly amount: number;
  readonly entry: number;
}

/** What one agent's decisions add up to. It counts as they come, so the list of them can stay short. */
export interface Tally {
  readonly held: Partial<Readonly<Record<Side, Holding>>>;
  readonly trades: number;
  readonly won: number;
  readonly made: number;
  readonly refused: number;
  /** Orders that went through. Each one costs a fee. */
  readonly orders: number;
}

export const NO_TALLY: Tally = { held: {}, trades: 0, won: 0, made: 0, refused: 0, orders: 0 };

/** Looks in a row that led to nothing. */
export interface IdleRun {
  readonly from: number;
  readonly to: number;
  readonly times: number;
}

/** One agent's decisions, oldest first. Deciding to do nothing is most of them, so those are only counted. */
export interface AgentLog {
  readonly acts: readonly DecisionView[];
  readonly idle: readonly IdleRun[];
  readonly tally: Tally;
}

export const EMPTY_LOG: AgentLog = { acts: [], idle: [], tally: NO_TALLY };
