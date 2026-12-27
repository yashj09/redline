import type { StrategyOption } from "../lib/wire";
import type { Account } from "./account";
import { NEW_DRAFT } from "./rules";
import { wordsFor } from "./strategy-words";

/** Set up, but never funded, or emptied while it was stopped. */
export const isEmpty = ({ status, worth }: Account): boolean => status === "stopped" && worth < 0.01;

export function nameOf({ row, nth }: Account, options: readonly StrategyOption[]): string {
  const { name } = wordsFor(row.strategyKind, options);
  return nth > 1 ? `${name} ${nth}` : name;
}

/** What saving a rule does besides that. The contract takes no new rules for one whose time is up, unless they also say when they end. */
export function alsoSaves({ status, needsYou }: Account): { readonly note: string; readonly button: string } | null {
  if (status === "expired") {
    return {
      note: `Its time is up. Saving this also gives it ${NEW_DRAFT.days} more days, and starts the agent again.`,
      button: ` and add ${NEW_DRAFT.days} days`,
    };
  }
  return needsYou || status === "stopped" ? { note: "Saving this also starts the agent again.", button: " and start" } : null;
}

/** A stopped agent cannot sell, so a trade it still holds is the owner's to deal with. */
export const waitsForOwner = ({ needsYou, status, inMarket }: Account): boolean =>
  needsYou || (status === "stopped" && inMarket > 0);
