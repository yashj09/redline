import { shortUsd, usd } from "../lib/money";
import { behindEach, tradeSize } from "./review";
import { feeProblem, FINER_RULES, LEAST_TO_TRADE, readAmount, readFinerRule, type Rules } from "./rules";

export type FieldName = "limit" | "leverage" | "silence" | "fee" | "days" | "brake" | "deposit";

export interface FieldWords {
  readonly name: FieldName;
  readonly label: string;
  readonly before?: string;
  readonly after?: string;
  readonly note: (rules: Rules) => string;
  /** Fixed once the contract is made. */
  readonly fixed?: true;
}

const HIGHEST_LIMIT = 1_000_000;

export const LIMIT_FIELDS: readonly FieldWords[] = [
  { name: "limit", label: "Maximum in market", before: "$", note: () => "The contract refuses orders above this." },
  {
    name: "leverage", label: "Leverage at entry", after: "\u00d7",
    note: (rules) => `${shortUsd(behindEach(rules))} behind each ${shortUsd(tradeSize(rules.limit))} trade, checked as it opens.`,
  },
  { name: "silence", label: "Silence allowed", after: "s", note: () => "Then anyone can close the account.", fixed: true },
  { name: "fee", label: "Closing fee", before: "$", note: () => "Paid to the person who closes it.", fixed: true },
  { name: "days", label: "Duration", after: "days", note: () => "You can renew it." },
];

export const BRAKE_FIELD: FieldWords = {
  name: "brake", label: "Stop after losing", before: "$", note: () => "The agent sells and locks. Losses can overshoot.",
};

/** What someone typed as the most in the market, or why it cannot be. */
export function readLimit(typed: string): number | string {
  const amount = readAmount(typed);
  if (amount === null || amount < 1) return "Type an amount of $1 or more.";
  return amount > HIGHEST_LIMIT ? `The most is ${shortUsd(HIGHEST_LIMIT)}.` : amount;
}

export function readField(name: Exclude<FieldName, "deposit">, typed: string): number | string {
  return name === "limit" ? readLimit(typed) : readFinerRule(FINER_RULES.find((rule) => rule.name === name)!, typed);
}

/** The first rule that does not go with the others. */
export const clash = (rules: Rules, deposit: number | null): { readonly name: FieldName; readonly why: string } | null => {
  const fee = deposit === null ? null : feeProblem(rules.fee, deposit);
  return fee ? { name: "fee", why: fee } : null;
};

/** What the deposit makes possible under this limit. */
export function depositWords(deposit: number, { limit, leverage }: Rules): string {
  if (deposit < LEAST_TO_TRADE) return `Too little to trade with. It needs about ${usd(LEAST_TO_TRADE)}.`;
  if (deposit > limit) return `At most ${usd(limit)} of it can be in the market at once.`;
  const reach = Math.min(limit, deposit * leverage);
  return reach > deposit ? `It can borrow to put up to ${usd(reach)} in the market.` : "All of it can be in the market.";
}
