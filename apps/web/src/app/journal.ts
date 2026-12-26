import { signedUsd, usd, xlmPrice } from "../lib/money";
import { price18ToNumber, tokenAmountToNumber } from "../lib/units";
import type { DecisionView } from "../lib/wire";
import type { Answered } from "./ask";
import type { Day, Entry } from "./history";

export type RowKind = "trade" | "refusal" | "mode" | "owner";

/** One line of the journal, with its numbers in their own columns. */
export interface JournalRow {
  readonly id: string;
  /** Agent seconds. */
  readonly at: number;
  readonly since?: number;
  readonly kind: RowKind;
  readonly tag: string;
  readonly what: string;
  readonly size: string;
  readonly price: string;
  readonly result: number | null;
  /** The contract, or the agent's own copy of its rules, said no. */
  readonly refused: boolean;
  /** Still going on. */
  readonly open: boolean;
  readonly entry?: Entry;
  readonly answered?: Answered;
}

const KINDS: Readonly<Record<Entry["kind"], RowKind>> = {
  trade: "trade", refused: "refusal", "held-back": "refusal", mode: "mode", owner: "owner",
};
const TAGS: Readonly<Record<Entry["kind"], string>> = {
  trade: "TRADE", refused: "REFUSED", "held-back": "NOT SENT", mode: "BRAKE", owner: "YOU",
};

const sizeOf = ({ asked, fill }: DecisionView): string => {
  const size = fill?.notional ?? asked;
  return size === undefined ? "" : usd(tokenAmountToNumber(size));
};

function rowOf(entry: Entry): JournalRow {
  const { id, at, since, kind, title, detail, decisions, trade } = entry;
  const base = {
    id, at, kind: KINDS[kind],
    tag: kind === "owner" && !title.startsWith("You") ? "OTHER" : TAGS[kind], refused: kind === "refused", open: false, result: null, size: "", price: "", entry,
    ...(since === undefined ? {} : { since }),
  };
  if (trade) {
    const { side, amount, entry: bought, exit, made, to } = trade;
    return {
      ...base,
      what: `${side === "long" ? "Long" : "Short"} XLM-PERP. ${to === null ? detail : exit === null ? "Sold when the account closed." : detail.replace(/^(Made|Lost) \$[\d.,]+\. |^Broke even\. /, "")}`.trim(),
      size: usd(amount),
      price: exit === null ? xlmPrice(bought) : `${xlmPrice(bought)} \u2192 ${xlmPrice(exit)}`,
      result: made,
      open: to === null,
    };
  }
  const last = decisions.at(-1);
  const times = decisions.length > 1 ? ` ${decisions.length} times.` : "";
  return {
    ...base,
    what: `${kind === "refused" ? "" : `${title} `}${detail}${times}`.trim(),
    ...(last && kind !== "mode" ? { size: sizeOf(last), price: xlmPrice(price18ToNumber(last.price)) } : {}),
  };
}

/** The visitor's own questions to the contract on testnet. They are not the agent's, and nothing was submitted. */
function askRow(answered: Answered): JournalRow {
  const { id, at, amount, limit, answer } = answered;
  const refused = answer.kind === "refused";
  return {
    id: `ask-${id}`, at, kind: "refusal", refused, open: false, result: null, price: "", size: usd(amount), answered,
    tag: refused ? "REFUSED" : answer.kind === "within-limits" ? "ALLOWED" : "NO ANSWER",
    what: refused
      ? `You asked the testnet contract. It is over its ${usd(limit)} limit.`
      : answer.kind === "within-limits" ? `You asked the testnet contract. It is inside its ${usd(limit)} limit.` : `You asked the testnet contract. ${answer.reason}.`,
  };
}

/** Newest first. */
export const journalOf = (days: readonly Day[], asked: readonly Answered[]): readonly JournalRow[] =>
  [...days.flatMap(({ entries }) => entries.map(rowOf)), ...asked.map(askRow)].sort((a, b) => b.at - a.at);

export interface Totals {
  readonly trades: number;
  readonly won: number;
  /** Null when a trade ended for a price nobody recorded. */
  readonly made: number | null;
  readonly refused: number;
  readonly looked: number;
  readonly lookedHolding: number;
}

export function totalsOf(days: readonly Day[], rows: readonly JournalRow[]): Totals {
  const closed = rows.filter(({ entry, open }) => entry?.trade !== undefined && !open);
  const made = closed.reduce<number | null>((sum, { result }) => (sum === null || result === null ? null : sum + result), 0);
  const holding = days.reduce((sum, { idle }) => sum + idle.holding, 0);
  return {
    trades: closed.length,
    won: closed.filter(({ result }) => result !== null && result >= 0.005).length,
    made,
    refused: rows.filter(({ refused }) => refused).reduce((sum, { entry }) => sum + Math.max(1, entry?.decisions.length ?? 1), 0),
    looked: holding + days.reduce((sum, { idle }) => sum + idle.flat, 0),
    lookedHolding: holding,
  };
}

export const resultText = (result: number | null): string => (result === null ? "" : signedUsd(result));
