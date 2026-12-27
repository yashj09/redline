import { shortUsd, usd, xlmPrice } from "../lib/money";
import { price18ToNumber, tokenAmountToNumber } from "../lib/units";
import type { ContractId, DecisionView, TxRecord } from "../lib/wire";
import { actOf, wasRefused } from "./acts";
import type { Answered } from "./ask";
import { ownerWords } from "./history-words";

export type Tag = "AGENT" | "TRADE" | "CHAIN" | "BRAKE" | "BEAT" | "PRICE" | "YOU" | "OTHER";

/** The same, in words for a list. */
export const TAG_NAMES: Readonly<Record<Tag, string>> = {
  AGENT: "Agent", TRADE: "Trade", CHAIN: "Contract", BRAKE: "Brake", BEAT: "Check-in", PRICE: "Price", YOU: "You", OTHER: "Closure",
};

export interface LogLine {
  readonly id: string;
  /** Agent seconds. */
  readonly at: number;
  readonly tag: Tag;
  readonly text: string;
  /** How often it has happened in a row, when more than once. */
  readonly times?: number;
  readonly refused?: boolean;
  /** Only what it was thinking. Nothing happened. */
  readonly thought?: true;
}

const MOST_LINES = 240;

export interface Situation {
  readonly live: boolean;
  /** Dollars. Null for something that happened before this page was open, when the limit may have been another. */
  readonly limit: number | null;
}

/** In practice no contract is involved, and the log says so. */
const contract = (live: boolean): string => (live ? "contract" : "practice contract");

const inWords = (sentence: string): string => sentence.charAt(0).toLowerCase() + sentence.slice(1).replace(/\.$/, "");
const trimmed = (why: string): string => inWords(why).replace(/^the /, "").replace(" was ", " ").replace("it had hit its own brake", "hit its brake");

/** The error by its number and its name in the contract, like "#7 OrderTooLarge". */
export const errorIn = (text: string): string | null => /#\d+(?: [A-Z]\w+)?/.exec(text)?.[0] ?? null;

function tradeLines(decision: DecisionView, { live, limit }: Situation): readonly LogLine[] {
  const { id, at, intentKind, intentSide, fill, asked } = decision;
  const size = fill?.notional ?? asked;
  // Older logs did not keep the size of a sale.
  const amount = size === undefined ? "all" : usd(tokenAmountToNumber(size));
  const price = xlmPrice(price18ToNumber(fill?.price ?? decision.price));
  const why = trimmed(actOf(decision)?.why ?? "");
  if (intentKind === "reduce") {
    const did = intentSide === "short" ? "closed short" : "sold";
    return [{ id, at, tag: "TRADE", text: `${did} ${amount} at ${price}, ${why}` }];
  }
  const did = intentSide === "short" ? "shorted" : "bought";
  return [
    { id: `${id}-ok`, at, tag: "CHAIN", text: `${contract(live)}: ${amount}${limit === null ? "" : ` inside ${shortUsd(limit)}`}, allowed` },
    { id, at, tag: "TRADE", text: `${did} ${amount} at ${price}, ${why}` },
  ];
}

/** What one decision adds to the log. Doing nothing adds nothing. */
export function decisionLines(decision: DecisionView, situation: Situation): readonly LogLine[] {
  const { id, at, intentKind, intentTo, rationale, asked, verdictDetail, outcomeError } = decision;
  if (wasRefused(decision)) {
    if (intentKind !== "open") return [];
    const error = errorIn(outcomeError ?? verdictDetail);
    const amount = asked === undefined ? "a trade" : usd(tokenAmountToNumber(asked));
    return error
      ? [{ id, at, tag: "CHAIN", refused: true, text: `${contract(situation.live)} refused ${amount}: ${error}` }]
      : [{ id, at, tag: "AGENT", text: `did not send ${amount}, its own check said no` }];
  }
  switch (intentKind) {
    case "open":
    case "reduce":
      return tradeLines(decision, situation);
    case "set-mode": {
      const loss = /daily loss ([\d.]+) USDC > cap ([\d.]+)/.exec(rationale);
      const text =
        intentTo === "Stopped" ? "locked itself, only you can restart it"
          : intentTo === "Paused" ? "paused itself, the price stopped updating"
            : loss ? `lost ${usd(Number(loss[1]))}, brake was ${usd(Number(loss[2]))}: closing only`
              : "past its own brake: closing only";
      return [{ id, at, tag: "BRAKE", text }];
    }
    case "supply-idle":
    case "recall-idle":
    case "refinance":
      return [{ id, at, tag: "AGENT", text: inWords(actOf(decision)?.did ?? intentKind) }];
    default:
      return [];
  }
}

export function ownerLine(tx: TxRecord): LogLine | null {
  const words = ownerWords(tx);
  if (!words) return null;
  const failed = tx.status === "FAILED" ? ", but it didn\u2019t go through" : "";
  return { id: tx.hash, at: tx.at, tag: words.title.startsWith("You") ? "YOU" : "OTHER", text: `${inWords(words.title)}${failed}` };
}

/** What the visitor asked the deployed contract. This is the only line about a real contract in practice. */
export function askLine({ id, at, amount, limit, answer }: Answered): LogLine {
  const base = { id: `ask-${id}`, at, tag: "CHAIN" } as const;
  switch (answer.kind) {
    case "refused":
      return { ...base, refused: true, text: `testnet contract refused ${usd(amount)}: #7 OrderTooLarge` };
    case "within-limits":
      return { ...base, text: `testnet contract: ${usd(amount)} inside ${shortUsd(limit)}` };
    case "unavailable":
      return { ...base, tag: "YOU", text: `asked about ${usd(amount)}, no answer from testnet` };
  }
}

export const priceLine = (at: number, scenario: string | null): LogLine => ({
  id: `price-${at}-${scenario}`,
  at,
  tag: "PRICE",
  text:
    scenario === null ? "back to the live price"
      : /crash/.test(scenario) ? "script: the market crashes 15%"
        : scenario === "rally" ? "script: the price climbs 3%"
          : "script: a practice market starts here",
});

/** Adds lines in order. The same thing twice in a row is one line that counts. */
export function write(lines: readonly LogLine[], more: readonly LogLine[]): readonly LogLine[] {
  let next = lines;
  for (const line of more) {
    if (next.some(({ id }) => id === line.id)) continue;
    // Between two of the agent's own thoughts, its check-ins are one line however many there were.
    const same = line.tag === "BEAT" ? next.findLastIndex(({ tag }) => tag !== "PRICE") : -1;
    const last = next[same];
    if (last?.tag === "BEAT") {
      next = [...next.slice(0, same), ...next.slice(same + 1), { ...line, times: (last.times ?? 1) + 1 }];
    } else {
      const place = next.findLastIndex(({ at }) => at <= line.at) + 1;
      next = [...next.slice(0, place), line, ...next.slice(place)];
    }
  }
  return next === lines ? lines : next.slice(-MOST_LINES);
}

/** The log of an agent that was already running when the page opened. */
export function backlog(acts: readonly DecisionView[], txs: readonly TxRecord[], id: ContractId, live: boolean): readonly LogLine[] {
  const own = txs.filter(({ mandateId }) => mandateId === id).flatMap((tx) => ownerLine(tx) ?? []).reverse();
  const did = acts.flatMap((act) => decisionLines(act, { live, limit: null }));
  return write([], [...own, ...did].sort((a, b) => a.at - b.at));
}
