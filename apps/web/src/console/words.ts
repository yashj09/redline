import type { Mode, StrategyRow, UnwindReason } from "../lib/wire";

export const MODE_WORDS: Readonly<Record<Mode, string>> = {
  Normal: "Trading",
  ReduceOnly: "Closing only",
  Paused: "Paused",
  Stopped: "Locked",
};

export const UNWIND_WORDS: Readonly<Record<UnwindReason, string>> = {
  Killed: "You ended it",
  Expired: "Its rules expired",
  HeartbeatLapsed: "No check-in",
};

export function accountState(row: StrategyRow): string {
  if (row.lifecycle === "Unwound") return "Closed";
  if (row.lifecycle === "Killed") return "Ended";
  return MODE_WORDS[row.mode];
}

export function agentState(row: StrategyRow): string {
  if (row.lifecycle === "Unwound") return "Done";
  if (row.agentStatus === "errored") return "Stopped by an error";
  return row.agentRunning ? "Running" : "Not running";
}

const TX_WORDS: Readonly<Record<string, string>> = {
  "deploy Mandate": "New account",
  "owner set_mode(Normal)": "You let it trade",
  "owner set_mode(Stopped)": "You locked it",
  "force_open (unchecked)": "A trade past the agent\u2019s own checks",
  "unwind (stranger)": "A passer-by closed it",
  heartbeat: "Check-in",
};

/** Transactions the owner or a visitor caused, in plain words. Trades keep the label the Agent gave them. */
export function txWords(label: string): string {
  const name = label.replace(/^\[paper\] /, "");
  return TX_WORDS[name] ?? name.replace(/^deposit/, "Deposit");
}

export function clockTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
