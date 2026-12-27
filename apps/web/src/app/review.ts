import { usd } from "../lib/money";
import { TRADE_SIZE, type Rules } from "./rules";
import { wordsFor } from "./strategy-words";

const USUAL_MARGIN = 3;

export const tradeSize = (limit: number): number => Math.min(TRADE_SIZE, limit);

/** Dollars of its own the agent puts behind one trade. */
export const behindEach = ({ limit, leverage }: Pick<Rules, "limit" | "leverage">): number =>
  Math.max(USUAL_MARGIN, tradeSize(limit) / leverage);

export function endDate(now: number, days: number): string {
  return new Date((now + days * 86_400) * 1_000).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

const NAMES: readonly (readonly [keyof Rules, string, (value: never) => string])[] = [
  ["limit", "limit", usd],
  ["strategy", "strategy", (kind: string) => wordsFor(kind).name],
  ["brake", "loss brake", usd],
  ["leverage", "leverage", (times: number) => `${times}\u00d7`],
  ["days", "duration", (days: number) => `${days} days`],
];

/** Every rule the owner is about to change, from what to what. */
export const changesIn = (before: Rules, after: Rules): readonly string[] =>
  NAMES.filter(([name]) => before[name] !== after[name])
    .map(([name, words, say]) => `${words} ${say(before[name] as never)} \u2192 ${say(after[name] as never)}`);
