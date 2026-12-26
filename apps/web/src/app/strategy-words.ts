import type { StrategyOption } from "../lib/wire";
import { GUARD } from "./rules";

export interface StrategyWords {
  readonly name: string;
  readonly line: string;
  /** Finishes the sentence "It can". */
  readonly can: string;
  /** What it does while it holds nothing. */
  readonly waits: string;
}

const WORDS: Readonly<Record<string, StrategyWords>> = {
  trend: {
    name: "Trend Follower",
    line: "Buys when the price starts rising. Sells when it stops.",
    can: "trade XLM-PERP, long",
    waits: "It buys once the fast average is 12 bps above the slow one.",
  },
  breakout: {
    name: "Volatility Breakout",
    line: "Waits for a quiet price to jump, then goes with it.",
    can: "trade XLM-PERP, long or short",
    waits: "It trades once the price leaves its recent range faster than usual.",
  },
  basis: {
    name: "SDEX Basis",
    line: "Trades the gap between the perp and SDEX spot.",
    can: "trade XLM-PERP, long or short",
    waits: "It trades once the gap to SDEX spot reaches 40 bps.",
  },
  carry: {
    name: "Funding Carry",
    line: "Takes the side that other traders pay.",
    can: "trade XLM-PERP, long or short",
    waits: "It trades once the other side pays more than 10% a year.",
  },
  [GUARD]: {
    name: "Loan Protection",
    line: "Shorts XLM when your Blend loan gets weak.",
    can: "trade XLM-PERP, short, to cover your loan",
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
export function trackRecord(kind: string, live: boolean): { readonly text: string; readonly tone: "gain" | "faint" | "brake" } {
  if (!live && kind === GUARD) return { text: "traded on testnet, needs a live loan", tone: "brake" };
  if (!live && cannotPractise(kind)) return { text: "can\u2019t trade in practice", tone: "brake" };
  if (kind === "trend" || kind === GUARD) return { text: "traded on testnet", tone: "gain" };
  return { text: "practice only so far", tone: "faint" };
}

export function wordsFor(kind: string, options: readonly StrategyOption[] = []): StrategyWords {
  const option = options.find(({ id }) => id === kind);
  const line = option?.description ?? "";
  return WORDS[kind] ?? { name: option?.name ?? kind, line, can: "trade XLM-PERP", waits: "It waits for its next chance." };
}

/** Every strategy the Agent offers. The page knows them before the Agent has answered. */
export function offered(options: readonly StrategyOption[]): readonly string[] {
  if (options.length === 0) return ORDER;
  const known = ORDER.filter((kind) => options.some(({ id }) => id === kind));
  return [...known, ...options.map(({ id }) => id).filter((id) => !known.includes(id))];
}
