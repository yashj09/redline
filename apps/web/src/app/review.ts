import { shortUsd, signedUsd, usd } from "../lib/money";
import { TRADE_SIZE, type Rules } from "./rules";
import { wordsFor } from "./strategy-words";

export interface Review {
  readonly can: readonly string[];
  readonly cannot: readonly string[];
}

const USUAL_MARGIN = 3;

export const tradeSize = (limit: number): number => Math.min(TRADE_SIZE, limit);

/** Dollars of its own the agent puts behind one trade. */
export const behindEach = ({ limit, leverage }: Pick<Rules, "limit" | "leverage">): number =>
  Math.max(USUAL_MARGIN, tradeSize(limit) / leverage);

export function endDate(now: number, days: number): string {
  return new Date((now + days * 86_400) * 1_000).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

/** The whole agreement in short lines. */
export function reviewOf(rules: Rules, now: number): Review {
  const { limit, strategy, brake, silence, fee, days } = rules;
  return {
    can: [
      `${wordsFor(strategy).can}, ${shortUsd(tradeSize(limit))} at a time`,
      `lose money, and stop itself near ${signedUsd(-brake)}. A fast market can overshoot that.`,
      `be closed by anyone after ${silence} s of silence${fee > 0 ? `, for a ${usd(fee)} thank-you fee` : ""}`,
      `go on until ${endDate(now, days)}`,
    ],
    cannot: [`hold more than ${usd(limit)} in the market`, "move money anywhere but your wallet", "change any of these rules"],
  };
}

const NAMES: readonly (readonly [keyof Rules, string, (value: never) => string])[] = [
  ["limit", "limit", usd],
  ["strategy", "strategy", (kind: string) => wordsFor(kind).name],
  ["brake", "loss brake", usd],
  ["leverage", "leverage", (times: number) => `${times}x`],
  ["days", "ends in", (days: number) => `${days} days`],
];

/** Every rule the owner is about to change, from what to what. */
export const changesIn = (before: Rules, after: Rules): readonly string[] =>
  NAMES.filter(([name]) => before[name] !== after[name])
    .map(([name, words, say]) => `${words} ${say(before[name] as never)} \u2192 ${say(after[name] as never)}`);
