import type { ContractAnswer } from "../lib/contract-check";
import { usd } from "../lib/money";
import { readAmount } from "./rules";

/** The limit inside the contract on testnet that the prompt asks. Nobody can change it from here. */
export const ASKED_LIMIT = 20;
/** What "Break the limit" asks for. */
export const TOO_MUCH = 50;
export const MOST_TO_ASK = 1_000_000;

export type Ask =
  | { readonly kind: "none" }
  | { readonly kind: "asking"; readonly id: number; readonly amount: number; readonly since: number }
  | { readonly kind: "answered"; readonly id: number; readonly amount: number; readonly answer: ContractAnswer };

/** A question the contract has answered, or one that got no answer. */
export interface Answered {
  readonly id: number;
  /** Agent seconds. */
  readonly at: number;
  readonly amount: number;
  readonly limit: number;
  readonly answer: ContractAnswer;
}

export const NO_ASK: Ask = { kind: "none" };

export function askProblem(typed: string): string | null {
  const amount = readAmount(typed);
  if (amount === null || amount <= 0) return "Type an amount, like 50 or 20.01.";
  return amount > MOST_TO_ASK ? "Type $1,000,000 or less." : null;
}

export interface AskWords {
  readonly title: string;
  /** The first says it all. A narrow panel leaves out the rest. */
  readonly lines: readonly string[];
  readonly tone: "refused" | "fine" | "silent";
}

/** The contract's own answer, in words. Without one there is no verdict. */
export function askWords({ amount, answer }: Extract<Ask, { kind: "answered" }>): AskWords {
  switch (answer.kind) {
    case "refused":
      return { tone: "refused", title: "error #7 OrderTooLarge", lines: [`${usd(amount)} is over the ${usd(ASKED_LIMIT)} limit.`, "Nothing was bought."] };
    case "within-limits":
      return { tone: "fine", title: `${usd(amount)} is fine for one trade.`, lines: ["The size check passed.", "Nothing was submitted."] };
    case "unavailable":
      return { tone: "silent", title: "No verdict this time.", lines: [`${answer.reason}.`] };
  }
}
