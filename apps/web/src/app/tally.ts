import { price18ToNumber, tokenAmountToNumber } from "../lib/units";
import type { DecisionView, Side } from "../lib/wire";
import { wasRefused } from "./acts";
import { refusal } from "./history-words";
import type { Holding, Tally } from "./log";

const LEAST_WIN = 0.005;

export function madeOn(side: Side, { amount, entry }: Holding, exit: number): number {
  return (amount * (side === "long" ? exit - entry : entry - exit)) / entry;
}

export function buyMore(held: Holding | undefined, amount: number, price: number): Holding {
  const total = (held?.amount ?? 0) + amount;
  return { amount: total, entry: ((held?.amount ?? 0) * (held?.entry ?? 0) + amount * price) / total };
}

export function count(tally: Tally, decision: DecisionView): Tally {
  const { fill, intentKind } = decision;
  if (!fill) {
    const refused = intentKind === "open" && wasRefused(decision) && refusal(decision) !== null;
    return refused ? { ...tally, refused: tally.refused + 1 } : tally;
  }
  const { side } = fill;
  const [amount, price] = [tokenAmountToNumber(fill.notional), price18ToNumber(fill.price)];
  const { [side]: held, ...others } = tally.held;
  const orders = tally.orders + 1;
  if (intentKind === "open") return { ...tally, orders, held: { ...others, [side]: buyMore(held, amount, price) } };
  if (!held) return { ...tally, orders };
  const made = madeOn(side, held, price);
  return { ...tally, orders, held: others, trades: tally.trades + 1, won: tally.won + (made >= LEAST_WIN ? 1 : 0), made: tally.made + made };
}
