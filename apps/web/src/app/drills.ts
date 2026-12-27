import type { ConsoleState } from "../lib/wire";
import type { Account } from "./account";
import { isEmpty } from "./account-words";
import { fuseSeconds } from "./fuse";

/** Where the agent on screen is, in the order a visitor can live through it. */
export type Phase = "starting" | "waiting" | "trading" | "falling" | "closing-only" | "locked" | "silent" | "claimable" | "closed";

const CRASHES = new Set(["crash", "flash-crash"]);

export function phaseOf(account: Account | null, state: ConsoleState | null): Phase {
  if (!account || !state) return "starting";
  const { row } = account;
  if (row.lifecycle === "Unwound") return "closed";
  // One that its owner stopped or never started has nobody to check in, and that is no silence.
  if (account.status === "stopped" && (row.heartbeat.sending || isEmpty(account))) return "locked";
  if (!row.heartbeat.sending || !row.agentRunning) return row.unwindable ? "claimable" : "silent";
  if (row.mode === "Stopped") return "locked";
  if (row.mode === "ReduceOnly") return "closing-only";
  if (row.usage.inMarket === 0n || row.mode === "Paused") return "waiting";
  return CRASHES.has(state.feed?.scenario ?? "") ? "falling" : "trading";
}

/** It works, or it is about to. Nothing here needs anyone. */
export const isCalm = (phase: Phase): boolean => phase === "starting" || phase === "waiting" || phase === "trading";

/** What a visitor has seen hold, on this page. */
export interface Passed {
  /** The deployed contract refused an order over its limit. */
  readonly limit: boolean;
  /** An agent locked itself after a loss. */
  readonly brake: boolean;
  /** A passer-by closed the account of a silent agent, and the money came back. */
  readonly silence: boolean;
}

export const NONE_PASSED: Passed = { limit: false, brake: false, silence: false };

export type DrillAction = "break" | "crash" | "kill";

/** One of the three safety tests. */
export interface Drill {
  readonly name: string;
  readonly label: string;
  readonly action: DrillAction;
  readonly passed: boolean;
  /** Why it cannot run now. Null when it can. */
  readonly why: string | null;
}

export type Place = 0 | 1 | 2;
export type Drills = readonly [Drill, Drill, Drill];

export interface DrillState {
  readonly phase: Phase;
  readonly busy: boolean;
  /** Nobody is starting an agent, so waiting does not help. */
  readonly nobody: boolean;
  readonly asking: boolean;
  /** It has had a trade open, so an empty account means it is between two. */
  readonly traded: boolean;
  readonly passed: Passed;
}

/** Why each test has to wait, in their order. */
function reasons({ phase, busy, nobody, asking, traded }: DrillState): readonly [string | null, string | null, string | null] {
  const wait = busy ? "one moment" : null;
  const ask = asking ? "asking" : null;
  switch (phase) {
    case "starting": {
      const none = nobody ? "no agent yet" : "the agent is starting";
      return [ask, none, none];
    }
    case "waiting":
      return [ask, traded ? "between trades" : "no trade yet", wait];
    case "trading":
      return [ask, wait, wait];
    case "falling":
    case "closing-only":
      return ["the market is crashing", "running now", "the market is crashing"];
    case "locked":
      return ["the agent is locked", "the agent is locked", wait];
    case "silent":
    case "claimable":
      return ["the agent is silent", "the agent is silent", "running now"];
    case "closed":
      return ["the account is closed", "the account is closed", "the account is closed"];
  }
}

/** The three safety tests as they stand, and the one to do next: the first that has not passed and can run. */
export function drillsFor(state: DrillState): { readonly drills: Drills; readonly next: Place | null } {
  const { passed } = state;
  const [limit, brake, silence] = reasons(state);
  const drills: Drills = [
    { name: "Limit", label: "Test a $50 order", action: "break", passed: passed.limit, why: limit },
    { name: "Brake", label: "Crash the market", action: "crash", passed: passed.brake, why: brake },
    { name: "Silence", label: "Silence the agent", action: "kill", passed: passed.silence, why: silence },
  ];
  const left = ([0, 1, 2] as const).filter((place) => !drills[place].passed);
  // An agent between two trades is back in a few seconds. Offering another test for that long would only confuse.
  const now = state.phase === "waiting" ? undefined : left.find((place) => drills[place].why === null);
  return { drills, next: now ?? left[0] ?? null };
}

/** States no test leads to, and that only its owner can end. */
export const needsOwnerFirst = ({ status, needsYou }: Account): boolean =>
  ["paused", "error", "expired", "ended"].includes(status) || (status === "closing-only" && needsYou);

/** Real seconds until the contract lets anyone close a silent account. */
export const closableIn = (account: Account | null, clockSpeed: number, now: number): number =>
  account ? fuseSeconds(account, clockSpeed, now) / clockSpeed : 0;
