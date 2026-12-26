import type { DecisionView } from "../lib/wire";

const MOST_ACTS = 1_000;
const DAY_SECONDS = 86_400;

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
}

export const EMPTY_LOG: AgentLog = { acts: [], idle: [] };

export function append(log: AgentLog, decision: DecisionView): AgentLog {
  const { acts, idle } = log;
  if (decision.intentKind !== "hold") {
    if (acts.some(({ id }) => id === decision.id)) return log;
    return { ...log, acts: [...acts, decision].slice(-MOST_ACTS) };
  }
  const last = idle.at(-1);
  const act = acts.at(-1);
  const joins =
    last && (!act || act.at <= last.to) && Math.floor(last.to / DAY_SECONDS) === Math.floor(decision.at / DAY_SECONDS);
  return joins
    ? { ...log, idle: [...idle.slice(0, -1), { ...last, to: decision.at, times: last.times + 1 }] }
    : { ...log, idle: [...idle, { from: decision.at, to: decision.at, times: 1 }] };
}

/** `acted` reaches further back than `recent`, which also holds the times nothing happened. Both are newest first. */
export function logOf(acted: readonly DecisionView[], recent: readonly DecisionView[]): AgentLog {
  const holds = recent.filter(({ intentKind }) => intentKind === "hold");
  return [...holds, ...acted].reverse().sort((a, b) => a.at - b.at).reduce(append, EMPTY_LOG);
}

export function explained(log: AgentLog, id: string, explanation: NonNullable<DecisionView["explanation"]>): AgentLog {
  return { ...log, acts: log.acts.map((act) => (act.id === id ? { ...act, explanation } : act)) };
}

/** Whether the agent, rather than the owner, was the last to stop it. */
export function stoppedItself({ acts }: AgentLog, ownerStoppedAt: number): boolean {
  const last = acts.findLast(({ intentKind, intentTo, verdictKind, txStatus }) =>
    intentKind === "set-mode" && intentTo === "Stopped" && verdictKind === "allowed" && txStatus !== "FAILED");
  return last !== undefined && last.at >= ownerStoppedAt;
}
