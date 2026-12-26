import type { Account } from "./account";

/** The things an owner can do to an agent, whichever button, key or command asks for them. */
export type OwnerAction = "withdraw" | "limit" | "add" | "stop" | "rules" | "loan";

interface Situation {
  readonly current: Account | null;
  readonly live: boolean;
  /** The money is leaving, or has just left, so the window about it stays. */
  readonly closing: boolean;
}

const CLOSED = "This account is closed.";

/** Why an action has nothing to do right now. Null when it can go ahead. */
export function whyNot(action: OwnerAction, { current, live, closing }: Situation): string | null {
  if (!current) return "There is no agent yet.";
  if (action === "loan") {
    if (!live) return "Loans need the real Blend pools, so practice has none.";
    // The contract closes an account even when its cash cannot repay the loan, and only the owner can repay it after that.
    return current.status === "closed" && !current.row.lending.loan ? CLOSED : null;
  }
  if (action === "withdraw" && closing) return null;
  if (current.status === "closed") return CLOSED;
  // A killed account takes nothing but its last step, which is the withdrawal.
  if (current.status === "ended" && action !== "withdraw") return "This account is closing. Take the rest of the money out.";
  if (action === "stop" && current.row.mode === "Stopped") return "It has already stopped.";
  return null;
}
