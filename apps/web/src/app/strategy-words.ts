import type { StrategyOption } from "../lib/wire";
import { GUARD } from "./rules";

export interface StrategyWords {
  readonly name: string;
  readonly line: string;
  /** The positions it opens. */
  readonly opens: string;
  /** What it does while it holds nothing. */
  readonly waits: string;
}

const WORDS: Readonly<Record<string, StrategyWords>> = {
  trend: {
    name: "Trend Follower",
    line: "Buys when the price starts rising. Sells when it stops.",
    opens: "long",
    waits: "It buys once the fast average is 12 bps above the slow one.",
  },
  breakout: {
    name: "Volatility Breakout",
    line: "Waits for a quiet price to jump, then goes with it.",
    opens: "long or short",
    waits: "It trades once the price leaves its recent range faster than usual.",
  },
  basis: {
    name: "SDEX Basis",
    line: "Trades the gap between the perp and SDEX spot.",
    opens: "long or short",
    waits: "It trades once the gap to SDEX spot reaches 40 bps.",
  },
  carry: {
    name: "Funding Carry",
    line: "Takes the side that other traders pay.",
    opens: "long or short",
    waits: "It trades once the other side pays more than 10% a year.",
  },
  [GUARD]: {
    name: "Loan Protection",
    line: "Shorts XLM when your Blend loan gets weak.",
    opens: "short",
    waits: "It shorts XLM once the health of your loan falls below 1.35.",
  },
};

/** The order the page lists them in. */
const ORDER = Object.keys(WORDS);

/** The practice market has a price, but no other traders to pay a carry and no Blend loan to protect. */
export const cannotPractise = (kind: string): boolean => kind === "carry" || kind === GUARD;

export const whyNotInPractice = (kind: string): string =>
  kind === GUARD
    ? "It protects a real Blend loan, and practice has none."
    : "It needs real payments between traders, and practice has none.";

/** Where each strategy has really traded. Only two have done so with the deployed contracts. */
export function trackRecord(kind: string, live: boolean): { readonly text: string; readonly tone: "gain" | "muted" | "brake" } {
  if (!live && kind === GUARD) return { text: "Needs a live loan", tone: "brake" };
  if (!live && cannotPractise(kind)) return { text: "Unavailable in practice", tone: "brake" };
  if (kind === "trend" || kind === GUARD) return { text: "Traded on testnet", tone: "gain" };
  return { text: "Practice only so far", tone: "muted" };
}

export function wordsFor(kind: string, options: readonly StrategyOption[] = []): StrategyWords {
  const option = options.find(({ id }) => id === kind);
  const line = option?.description ?? "";
  return WORDS[kind] ?? { name: option?.name ?? kind, line, opens: "long or short", waits: "It waits for its next chance." };
}

/** Every strategy the Agent offers. The page knows them before the Agent has answered. */
export function offered(options: readonly StrategyOption[]): readonly string[] {
  if (options.length === 0) return ORDER;
  const known = ORDER.filter((kind) => options.some(({ id }) => id === kind));
  return [...known, ...options.map(({ id }) => id).filter((id) => !known.includes(id))];
}
