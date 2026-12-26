import { tokenAmountToNumber, type ConsoleState, type ContractId, type StrategyRow } from "../lib/wire";
import { cents } from "./rules";
import { GUARD } from "./strategy-words";

const LEDGER_SECONDS = 5;
const DAY = 86_400;

export type Status =
  | "trading"
  | "closing-only"
  | "stopped"
  /** The agent hit its own brake. */
  | "locked"
  | "paused"
  /** No check-in, or no agent to send one. */
  | "quiet"
  | "expired"
  | "error"
  /** The owner ended it, but the money is not out yet. */
  | "ended"
  | "closed";

/** One agent and its money, in dollars and in the owner's words. */
export interface Account {
  readonly id: ContractId;
  readonly row: StrategyRow;
  /** Second, third and so on among the agents that trade the same way, closed ones included. */
  readonly nth: number;
  readonly status: Status;
  /** The owner has to decide something. */
  readonly needsYou: boolean;
  readonly worth: number;
  /** Since the owner last let it trade. */
  readonly result: number;
  readonly limit: number;
  readonly inMarket: number;
  /** Below zero after the owner moves the line under an open trade. */
  readonly room: number;
  readonly free: number;
  readonly lent: number;
  readonly lost: number;
  readonly brakeSetAt: number;
  /** Loss at which it brakes now. It is less than `brakeSetAt` once the account has shrunk. */
  readonly brake: number;
  readonly fee: number;
  readonly daysLeft: number;
  /** Agent seconds between check-ins. */
  readonly checkInEvery: number;
  readonly silenceAllowed: number;
}

function brakeNow({ equity, limits, usage }: StrategyRow): number {
  const best = Number(equity) / (1 - Math.min(9_999, usage.drawdownBps) / 10_000);
  const byShare = (best * limits.maxDrawdownBps) / 10_000 / 1e7;
  return cents(Math.min(tokenAmountToNumber(limits.maxDailyLoss), byShare));
}

function statusOf(row: StrategyRow, stoppedByAgent: boolean): Status {
  const { lifecycle, unwindable, agentStatus, agentRunning, heartbeat, mode, usage, limits, equity } = row;
  if (lifecycle === "Unwound") return "closed";
  if (lifecycle === "Killed") return "ended";
  if (unwindable === "Expired") return "expired";
  if (agentStatus === "errored") return "error";
  const parked = mode === "Stopped" && !agentRunning && (equity === 0n || !unwindable);
  if (!parked && (unwindable || !heartbeat.sending || !agentRunning)) return "quiet";
  switch (mode) {
    case "Stopped": {
      const braked = usage.dailyLoss > limits.maxDailyLoss || usage.drawdownBps > limits.maxDrawdownBps;
      return braked || stoppedByAgent ? "locked" : "stopped";
    }
    case "Paused":
      return "paused";
    case "ReduceOnly":
      return "closing-only";
    case "Normal":
      return "trading";
  }
}

const CALM: ReadonlySet<Status> = new Set(["trading", "closing-only", "stopped", "closed"]);

export function accountOf(row: StrategyRow, stoppedByAgent = false, nth = 1): Account {
  const status = statusOf(row, stoppedByAgent);
  const worth = cents(tokenAmountToNumber(row.equity));
  const result = cents(tokenAmountToNumber(row.pnl));
  const limit = cents(tokenAmountToNumber(row.limits.maxPositionNotional));
  const inMarket = cents(tokenAmountToNumber(row.usage.inMarket));
  const { heartbeatLedgers, expiresAtLedger, unwindBounty, maxDailyLoss } = row.limits;
  return {
    id: row.mandateId,
    row,
    nth,
    status,
    // A loan guard keeps its bet in closing-only mode, so it never locks itself and would wait there for good.
    needsYou: !CALM.has(status) || (status === "closing-only" && row.strategyKind === GUARD),
    worth,
    result,
    limit,
    inMarket,
    room: cents(limit - inMarket),
    free: Math.floor(Number(row.withdrawable) / 1e5) / 100,
    lent: cents(tokenAmountToNumber(row.lending.totalIdleSupplied)),
    lost: Math.max(0, cents(tokenAmountToNumber(row.usage.dailyLoss)), -result),
    brakeSetAt: cents(tokenAmountToNumber(maxDailyLoss)),
    brake: brakeNow(row),
    fee: cents(tokenAmountToNumber(unwindBounty)),
    daysLeft: Math.max(0, ((expiresAtLedger - row.heartbeat.currentLedger) * LEDGER_SECONDS) / DAY),
    checkInEvery: Math.max(1, Math.floor(heartbeatLedgers / 3)) * LEDGER_SECONDS,
    silenceAllowed: heartbeatLedgers * LEDGER_SECONDS,
  };
}

/** Home draws at most this many agents side by side. */
export const MOST_ON_HOME = 3;

export interface Accounts {
  /** Every agent whose contract is still open, in the order they were made. */
  readonly open: readonly Account[];
  /** The ones Home draws. The chosen one is always among them. */
  readonly shown: readonly Account[];
  readonly current: Account | null;
  /** Closed, but with a loan the owner still has to repay. */
  readonly owing: readonly Account[];
  readonly all: readonly Account[];
}

export function accountsOf(
  state: ConsoleState,
  chosen: ContractId | null,
  stoppedByAgent: (id: ContractId) => boolean = () => false,
): Accounts {
  const all = state.strategies.map((row, i, rows) => {
    const nth = rows.slice(0, i + 1).filter(({ strategyKind }) => strategyKind === row.strategyKind).length;
    return accountOf(row, stoppedByAgent(row.mandateId), nth);
  });
  const open = all.filter(({ status }) => status !== "closed");
  const busiest = [...open].sort(
    (a, b) => Number(b.row.agentRunning) - Number(a.row.agentRunning) || b.worth - a.worth,
  );
  const owing = all.filter(({ status, row }) => status === "closed" && row.lending.loan !== null);
  const lastClosed = all
    .filter(({ status }) => status === "closed")
    .reduce<Account | null>((last, account) =>
      last && last.row.heartbeat.lastLedger > account.row.heartbeat.lastLedger ? last : account, null);
  const current = all.find(({ id }) => id === chosen) ?? busiest[0] ?? owing[0] ?? lastClosed;

  const first = busiest.filter(({ id }) => id === current?.id);
  const drawn = [...new Set([...first, ...busiest])].slice(0, MOST_ON_HOME);
  return { open, shown: open.filter((account) => drawn.includes(account)), current, owing, all };
}
