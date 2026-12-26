import { price18ToNumber, tokenAmountToNumber, type DecisionView, type Side, type TxRecord } from "../../lib/wire";
import { actOf, wasRefused } from "../../practice/acts";
import { shortUsd, usd, xlmPrice } from "../../stage/money";
import type { AgentLog } from "../agent-log";
import { closedAt, heldBack, ownerActs, refusal } from "./history-words";

/** From nothing in the market, through every buy, back to nothing. */
export interface Trade {
  readonly side: Side;
  readonly from: number;
  /** Null while it is open. */
  readonly to: number | null;
  /** Null too when closing the account ended the trade, because no decision holds that price. */
  readonly amount: number;
  readonly entry: number;
  readonly exit: number | null;
  /** From the price alone. Each order also pays a small fee. */
  readonly made: number | null;
  readonly decisions: readonly DecisionView[];
}

export interface Ask {
  readonly at: number;
  readonly amount: number;
}

export interface Entry {
  readonly id: string;
  readonly at: number;
  /** Set when the entry covers a stretch of time. */
  readonly since?: number;
  readonly title: string;
  readonly detail: string;
  readonly kind: "trade" | "refused" | "held-back" | "mode" | "owner";
  readonly decisions: readonly DecisionView[];
  readonly tx?: TxRecord;
  readonly trade?: Trade;
}

export interface Day {
  readonly key: string;
  /** First and last moment of the day that this page knows about. */
  readonly from: number;
  readonly to: number;
  readonly entries: readonly Entry[];
  readonly trades: readonly Trade[];
  readonly refused: readonly Ask[];
  /** Null when a trade ended for a price the log does not hold. */
  readonly made: number | null;
  /** Looks that led to nothing, with a trade open and without. */
  readonly idle: { readonly holding: number; readonly flat: number };
  readonly lendingMoves: number;
}

export const dayKey = (at: number): string => new Date(at * 1000).toDateString();

function madeOn(side: Side, amount: number, entry: number, exit: number): number {
  return (amount * (side === "long" ? exit - entry : entry - exit)) / entry;
}

/** `end` is when the account closed, which sells whatever is still open. */
export function tradesOf(acts: readonly DecisionView[], end: number | null = null): readonly Trade[] {
  const open = new Map<Side, Trade>();
  const trades: Trade[] = [];
  for (const decision of acts) {
    const { fill, intentKind, at } = decision;
    if (!fill) continue;
    const { side } = fill;
    const amount = tokenAmountToNumber(fill.notional);
    const price = price18ToNumber(fill.price);
    const held = open.get(side);
    if (intentKind === "open") {
      const total = (held?.amount ?? 0) + amount;
      open.set(side, {
        side,
        from: held?.from ?? at,
        to: null,
        amount: total,
        entry: ((held?.amount ?? 0) * (held?.entry ?? 0) + amount * price) / total,
        exit: null,
        made: null,
        decisions: [...(held?.decisions ?? []), decision],
      });
    } else if (held) {
      open.delete(side);
      trades.push({
        ...held,
        to: at,
        exit: price,
        made: madeOn(side, held.amount, held.entry, price),
        decisions: [...held.decisions, decision],
      });
    }
  }
  const left = [...open.values()].map((trade) => ({ ...trade, to: end }));
  return [...trades, ...left].sort((a, b) => a.from - b.from);
}

export const madeWords = (made: number): string => {
  if (Math.abs(made) < 0.005) return "Broke even.";
  return made > 0 ? `Made ${usd(made)}.` : `Lost ${usd(made)}.`;
};

function tradeEntry(trade: Trade): Entry {
  const { side, from, to, amount, entry, exit, made, decisions } = trade;
  const last = actOf(decisions.at(-1)!);
  const bought =
    side === "long"
      ? `Bought ${shortUsd(amount)} of XLM at ${xlmPrice(entry)}`
      : `Bet ${shortUsd(amount)} on XLM falling, at ${xlmPrice(entry)}`;
  const common = { id: decisions[0]!.id, kind: "trade", decisions, trade } as const;
  if (to === null) return { ...common, at: from, title: `${bought}.`, detail: last?.why ?? "" };
  const ended = side === "long" ? "sold" : "closed";
  if (exit === null) {
    return {
      ...common,
      at: to,
      since: from,
      title: `${bought}, ${ended} when the account closed.`,
      detail: "What it brought in is part of what came back to you.",
    };
  }
  return {
    ...common,
    at: to,
    since: from,
    title: `${bought}, ${ended} at ${xlmPrice(exit)}.`,
    detail: `${madeWords(made ?? 0)} ${last?.why ?? ""}`,
  };
}

/** Agent decisions that are not part of a trade the log saw from its start. */
function otherEntry(decision: DecisionView): Entry | null {
  const base = { id: decision.id, at: decision.at, decisions: [decision] };
  if (wasRefused(decision)) {
    if (decision.intentKind !== "open") return null;
    const no = refusal(decision);
    return no ? { ...base, kind: "refused", ...no } : { ...base, kind: "held-back", ...heldBack(decision) };
  }
  const act = actOf(decision);
  return act && { ...base, kind: decision.intentKind === "set-mode" ? "mode" : "trade", title: act.did, detail: act.why };
}

const isLendingMove = ({ intentKind }: DecisionView) => intentKind === "supply-idle" || intentKind === "recall-idle";

/** The same refusal over and over is one line. The newest is kept. */
function mergeRepeats(entries: readonly Entry[]): readonly Entry[] {
  return entries.reduce<Entry[]>((merged, entry) => {
    const last = merged.at(-1);
    const repeats =
      last && (entry.kind === "refused" || entry.kind === "held-back") &&
      last.kind === entry.kind && last.detail === entry.detail;
    if (!repeats) return [...merged, entry];
    return [...merged.slice(0, -1), { ...entry, since: last.since ?? last.at, decisions: [...last.decisions, ...entry.decisions] }];
  }, []);
}

/** Everything one agent did, newest day first and newest entry first. */
export function historyOf(log: AgentLog, txs: readonly TxRecord[], now: number): readonly Day[] {
  const trades = tradesOf(log.acts, closedAt(txs));
  const inTrade = new Set(trades.flatMap(({ decisions }) => decisions.map(({ id }) => id)));
  const others = log.acts.filter((act) => !inTrade.has(act.id) && !isLendingMove(act));
  const entries = mergeRepeats(
    [
      ...trades.map(tradeEntry),
      ...others.flatMap((act) => otherEntry(act) ?? []),
      ...ownerActs(txs),
    ].sort((a, b) => a.at - b.at),
  );

  const keys = new Set([
    ...entries.map(({ at }) => dayKey(at)),
    ...trades.flatMap(({ from, to }) => [dayKey(from), dayKey(to ?? now)]),
    ...log.idle.map(({ from }) => dayKey(from)),
  ]);
  const holding = (at: number) => trades.some(({ from, to }) => from <= at && at <= (to ?? now));

  return [...keys]
    .map((key): Day => {
      const today = entries.filter(({ at }) => dayKey(at) === key);
      const idle = log.idle.filter(({ from }) => dayKey(from) === key);
      const dayTrades = trades.filter(({ from, to }) => dayKey(from) === key || dayKey(to ?? now) === key);
      const acts = log.acts.filter(({ at }) => dayKey(at) === key);
      const moments = [...today.flatMap(({ at, since }) => (since && dayKey(since) === key ? [since, at] : [at])),
        ...idle.flatMap(({ from, to }) => [from, to])];
      const times = (held: boolean) =>
        idle.filter(({ from, to }) => holding((from + to) / 2) === held).reduce((sum, run) => sum + run.times, 0);
      return {
        key,
        from: Math.min(...moments),
        to: dayKey(now) === key ? now : Math.max(...moments),
        entries: today.reverse(),
        trades: dayTrades,
        refused: acts
          .filter((act) => act.intentKind === "open" && wasRefused(act) && refusal(act) !== null)
          .map(({ at, asked }) => ({ at, amount: asked === undefined ? 0 : tokenAmountToNumber(asked) })),
        made: dayTrades
          .filter(({ to }) => to !== null && dayKey(to) === key)
          .reduce<number | null>((sum, { made }) => (sum === null || made === null ? null : sum + made), 0),
        idle: { holding: times(true), flat: times(false) },
        lendingMoves: acts.filter(isLendingMove).length,
      };
    })
    .sort((a, b) => b.from - a.from);
}
