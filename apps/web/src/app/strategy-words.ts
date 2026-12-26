import type { StrategyOption } from "../lib/wire";

export interface StrategyWords {
  readonly name: string;
  readonly line: string;
  /** Finishes the sentence "It can". */
  readonly can: string;
}

/** The strategy that guards a loan. It does nothing without one, so only the loan page offers it. */
export const GUARD = "hedge";

const WORDS: Readonly<Record<string, StrategyWords>> = {
  trend: {
    name: "Follow the trend",
    line: "Buys when the price starts rising. Sells when it stops.",
    can: "Buy XLM when the price starts rising, and sell when it stops.",
  },
  breakout: {
    name: "Catch the breakout",
    line: "Waits for a quiet price to jump, then goes with it.",
    can: "Trade XLM, up or down, when a quiet price suddenly jumps.",
  },
  carry: {
    name: "Collect the fees",
    line: "Takes the side that other traders pay to be against.",
    can: "Hold the side of XLM that other traders pay to be against.",
  },
  basis: {
    name: "Close the gap",
    line: "Trades when two Stellar markets disagree on the price of XLM.",
    can: "Trade XLM, up or down, when two Stellar markets disagree on its price.",
  },
  [GUARD]: {
    name: "Guard a loan",
    line: "Bets on XLM falling when your loan is at risk, so the two cancel out.",
    can: "Bet on XLM falling when your loan gets close to being sold off.",
  },
};

/** The practice market has a price, but no other traders to pay this one. */
export const cannotPractise = (kind: string): boolean => kind === "carry";

export function wordsFor(kind: string, options: readonly StrategyOption[] = []): StrategyWords {
  const option = options.find(({ id }) => id === kind);
  const line = option?.description ?? "";
  return WORDS[kind] ?? { name: option?.name ?? kind, line, can: line };
}

export function offered(options: readonly StrategyOption[], withGuard: boolean): readonly string[] {
  return options.map(({ id }) => id).filter((id) => withGuard || id !== GUARD);
}
