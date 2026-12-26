import type { Account } from "./account";
import type { Route } from "./route";

interface Situation {
  readonly current: Account | null;
  readonly live: boolean;
  /** The money is leaving, or has just left, so the page about it stays. */
  readonly closing: boolean;
}

const NEEDS_AGENT: ReadonlySet<Route> = new Set([
  "home", "change", "change/how", "change/review", "add", "history", "attention", "withdraw", "loan",
]);
/** These do nothing for an agent whose account is closed. */
const NEEDS_OPEN: ReadonlySet<Route> = new Set(["change", "change/how", "change/review", "add", "attention"]);

/** Where a screen that has nothing to do sends the owner. Null when they can stay. */
export function elsewhere(route: Route, { current, live, closing }: Situation): Route | null {
  if (!current) return NEEDS_AGENT.has(route) ? "setup" : null;
  if (route === "loan" && !live) return "home";
  if (current.status !== "closed") return null;
  // The contract closes an account even when its cash cannot repay the loan, and only the owner can repay it after that.
  if (route === "loan") return current.row.lending.loan ? null : "home";
  return NEEDS_OPEN.has(route) || (route === "withdraw" && !closing) ? "home" : null;
}
