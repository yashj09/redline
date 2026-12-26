import type { StrategyOption } from "../lib/wire";
import type { Account } from "./account";
import { wordsFor } from "./strategy-words";

/** Set up, but never funded, or emptied while it was stopped. */
export const isEmpty = ({ status, worth }: Account): boolean => status === "stopped" && worth < 0.01;

export function nameOf({ row, nth }: Account, options: readonly StrategyOption[]): string {
  const { name } = wordsFor(row.strategyKind, options);
  return nth > 1 ? `${name} ${nth}` : name;
}

/** A stopped agent cannot sell, so a trade it still holds is the owner's to deal with. */
export const waitsForOwner = ({ needsYou, status, inMarket }: Account): boolean =>
  needsYou || (status === "stopped" && inMarket > 0);
