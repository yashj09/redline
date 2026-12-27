import { signedUsd, usd, xlmPrice } from "../lib/money";
import { price18ToNumber, tokenAmountToNumber } from "../lib/units";
import type { DecisionView } from "../lib/wire";
import type { AgentLog } from "./log";
import type { Answered } from "./ask";
import { TAG_NAMES, type LogLine } from "./log-lines";
import type { Day, Entry } from "./history";
import { cents } from "./rules";

/** The last is what goes on by itself: prices and check-ins. */
export type RowKind = "trade" | "refusal" | "mode" | "owner" | "system";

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
  trade: "Trade", refused: "Refused", "held-back": "Not sent", mode: "Brake", owner: "You",
};

const sizeOf = ({ asked, fill }: DecisionView): string => {
  const size = fill?.notional ?? asked;
  return size === undefined ? "" : usd(tokenAmountToNumber(size));
};

function rowOf(entry: Entry): JournalRow {
  const { id, at, since, kind, title, detail, decisions, trade } = entry;
  const base = {
    id, at, kind: KINDS[kind],
    tag: kind === "owner" && !title.startsWith("You") ? "Closure" : TAGS[kind], refused: kind === "refused", open: false, result: null, size: "", price: "", entry,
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
    tag: refused ? "Refused" : answer.kind === "within-limits" ? "Allowed" : "No answer",
    what: refused
      ? `You asked the testnet contract. It is over its ${usd(limit)} limit.`
      : answer.kind === "within-limits" ? `You asked the testnet contract. It is inside its ${usd(limit)} limit.` : `You asked the testnet contract. ${answer.reason}.`,
  };
}

const BY_ITSELF: ReadonlySet<LogLine["tag"]> = new Set(["PRICE", "BEAT"]);

function lineRow({ id, at, tag, text, times }: LogLine): JournalRow {
  const what = `${text.charAt(0).toUpperCase()}${text.slice(1)}${times === undefined ? "" : ` \u00d7${times}`}`;
  return { id, at, kind: "system", tag: TAG_NAMES[tag], what, refused: false, open: false, result: null, price: "", size: "" };
}

/** Newest first. */
export const journalOf = (days: readonly Day[], asked: readonly Answered[], lines: readonly LogLine[] = []): readonly JournalRow[] =>
  [
    ...days.flatMap(({ entries }) => entries.map(rowOf)),
    ...asked.map(askRow),
    ...lines.filter(({ tag }) => BY_ITSELF.has(tag)).map(lineRow),
  ].sort((a, b) => b.at - a.at);

/** The row that holds a line of the log. A few lines can share one, like the steps of setting up. */
export function rowFor(rows: readonly JournalRow[], { id, at }: Pick<LogLine, "id" | "at">): JournalRow | null {
  const holds = ({ id: own, entry }: JournalRow) =>
    own === id || entry?.tx?.hash === id || (entry?.decisions.some((decision) => id === decision.id || id === `${decision.id}-ok`) ?? false);
  const near = (row: JournalRow) => Math.abs(row.at - at);
  return rows.find(holds) ?? rows.reduce<JournalRow | null>((best, row) => (best && near(best) <= near(row) ? best : row), null);
}

/** What the venue takes for each order, whatever its size. */
export const ORDER_FEE = 0.01;

export interface ResultPart {
  readonly name: string;
  readonly amount: number;
}

/** What a result is made of. Every part is a number the page has, and what they do not explain has a line of its own. */
export function partsOf(result: number, { made, orders }: Pick<Totals, "made" | "orders">, open: number | null): readonly ResultPart[] {
  const fees = -orders * ORDER_FEE;
  // The price a closing account sold at is in the result, and nowhere else.
  const trades = made ?? cents(result - fees);
  const rest = cents(cents(result) - cents(trades) - cents(open ?? 0) - cents(fees));
  return [
    { name: "Finished trades", amount: trades },
    ...(open === null ? [] : [{ name: "Open trade, for now", amount: open }]),
    { name: orders === 1 ? "Fee for 1 order" : `Fees for ${orders} orders`, amount: fees },
    ...(Math.abs(rest) < 0.005 ? [] : [{ name: Math.abs(rest) < 0.015 ? "Rounding" : "Interest and funding", amount: rest }]),
  ];
}

const moved = (amount: number, up: string, down: string): string => (amount >= 0.005 ? `${up} ${usd(amount)}` : amount <= -0.005 ? `${down} ${usd(amount)}` : "came out even");

/** The result in one line, and what it is made of in the next. */
export function resultWords(result: number, since: string, { trades, orders }: Pick<Totals, "trades" | "orders">, parts: readonly ResultPart[]): { readonly title: string; readonly text: string } {
  const period = since === "opened" ? "since it opened" : "since an earlier start";
  const title = Math.abs(result) < 0.005 ? `Even ${period}` : `${moved(result, "Up", "Down")} ${period}`;
  if (orders === 0) return { title, text: "It has not traded yet." };
  const of = (name: string) => parts.find((part) => part.name.startsWith(name))?.amount;
  const open = of("Open");
  const said = [
    trades > 0 ? `${trades === 1 ? "One finished trade" : `${trades} finished trades`} ${moved(of("Finished") ?? 0, "made", "lost")}.` : "",
    open === undefined ? "" : `The open ${trades > 0 ? "one" : "trade"} ${Math.abs(open) < 0.005 ? "is even" : open > 0 ? `is up ${usd(open)}` : `is down ${usd(open)}`}.`,
    `Fees took ${usd(orders * ORDER_FEE)}.`,
  ];
  return { title, text: said.filter(Boolean).join(" ") };
}

export interface Totals {
  readonly trades: number;
  readonly won: number;
  /** Null when a trade ended for a price nobody recorded. */
  readonly made: number | null;
  readonly refused: number;
  readonly orders: number;
  readonly looked: number;
  readonly lookedHolding: number;
}

/** `closed` is when the account has ended, which sold whatever was still open. */
export function totalsOf({ tally }: AgentLog, days: readonly Day[], asked: readonly Answered[], closed: boolean): Totals {
  const holding = days.reduce((sum, { idle }) => sum + idle.holding, 0);
  const soldAtTheEnd = closed ? Object.keys(tally.held).length : 0;
  return {
    trades: tally.trades + soldAtTheEnd,
    won: tally.won,
    made: soldAtTheEnd > 0 ? null : tally.made,
    refused: tally.refused + asked.filter(({ answer }) => answer.kind === "refused").length,
    orders: tally.orders,
    looked: holding + days.reduce((sum, { idle }) => sum + idle.flat, 0),
    lookedHolding: holding,
  };
}

export const resultText = (result: number | null): string => (result === null ? "" : signedUsd(result));
