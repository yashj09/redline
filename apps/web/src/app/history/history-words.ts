import { price18ToNumber, tokenAmountToNumber, type DecisionView, type TxRecord } from "../../lib/wire";
import { shortUsd, usd, xlmPrice } from "../../stage/money";
import type { Entry } from "./history";

type Words = Pick<Entry, "title" | "detail">;

const askedFor = ({ asked, intentSide }: DecisionView): string => {
  const amount = asked === undefined ? "a trade" : shortUsd(tokenAmountToNumber(asked));
  if (asked === undefined) return "It asked for a trade";
  return intentSide === "short" ? `It asked to bet ${amount} on XLM falling` : `It asked to buy ${amount} of XLM`;
};

const why = ({ verdictDetail, outcomeError }: DecisionView): string => outcomeError ?? verdictDetail;

/** What the contract, or the agent's own copy of its rules, says no to. */
const REFUSALS: readonly (readonly [RegExp, string])[] = [
  [/#7\b|exceeds maxOrderNotional/, "past your line"],
  [/#9\b|exceeds maxPositionNotional/, "past your line together with the open trade"],
  [/#8\b|leverage exceeds/, "with too little money behind it"],
  [/#4\b|forbids open/, "while it was not allowed to buy"],
  [/#10\b.*Expired|expired at ledger/, "after its rules had ended"],
  [/#3\b/, "after the account was closed"],
  [/loss limit tripped/, "after it had hit its brake"],
];

/** Null when nothing refused it: the money was short, or Stellar did not answer. */
export function refusal(decision: DecisionView): Words | null {
  const past = REFUSALS.find(([pattern]) => pattern.test(why(decision)))?.[1];
  return past ? { title: "Refused.", detail: `${askedFor(decision)}, ${past}.` } : null;
}

export function heldBack(decision: DecisionView): Words {
  const detail = /insufficient|not enough|#14\b|Token transfer/i.test(why(decision))
    ? "There was not enough free money behind the trade."
    : "Stellar didn\u2019t answer in time. It tries again by itself.";
  return { title: "Couldn\u2019t trade.", detail };
}

/** What kind of trade it was. Null for anything that did not go in. */
export function makeUp({ intentKind, intentSide, fill, behind }: DecisionView): string | null {
  if (intentKind !== "open" || !fill || behind === undefined) return null;
  const amount = shortUsd(tokenAmountToNumber(fill.notional));
  const bet = intentSide === "short" ? `a ${amount} bet on XLM falling` : `${amount} of XLM`;
  return `A leveraged perpetual: ${bet}, with ${shortUsd(tokenAmountToNumber(behind))} behind it.`;
}

/** Who said no, and to what. */
export function ruleCheck(decision: DecisionView, live: boolean): string {
  const { asked, verdictDetail, txStatus } = decision;
  const amount = asked === undefined ? "The trade" : usd(tokenAmountToNumber(asked));
  if (decision.intentKind === "reduce") return "Selling is always allowed while it has a fresh signed price.";
  if (decision.verdictKind === "allowed" && txStatus !== "FAILED") return `${amount} was inside your line. Allowed.`;
  const code = /#(\d+)\b/.exec(why(decision))?.[1];
  const contract = live ? "The contract" : "The practice contract";
  if (code) return `${contract} answered with error ${code}. Nothing was bought.`;
  return verdictDetail.startsWith("chain") ? "It never reached the contract." : "The agent\u2019s own check stopped it before it was sent.";
}

export function numbers(decision: DecisionView): string {
  const { fill, price } = decision;
  if (!fill) return `XLM was at ${xlmPrice(price18ToNumber(price))}.`;
  const at = price18ToNumber(fill.price);
  const amount = tokenAmountToNumber(fill.notional);
  return `${Math.round(amount / at)} XLM at ${xlmPrice(at)}, worth ${usd(amount)}.`;
}

const dollarsIn = (label: string): string => /([\d.]+) USDC/.exec(label)?.[1] ?? "0";

const OWNER_WORDS: readonly (readonly [RegExp, (label: string) => Words])[] = [
  [/^deploy Mandate/, () => ({ title: "You set it up.", detail: "It could not trade yet." })],
  [/^deposit/, (label) => ({ title: `You put in ${usd(Number(dollarsIn(label)))}.`, detail: "Only you can take it out." })],
  [/^withdraw/, (label) => ({ title: `You took out ${usd(Number(dollarsIn(label)))}.`, detail: "It went to your wallet." })],
  [/^owner set_mode\(Normal\)/, () => ({ title: "You let it trade.", detail: "Its brake counts from there." })],
  [/^owner set_mode\(Stopped\)/, () => ({ title: "You stopped it.", detail: "Your money stayed in the account." })],
  [/^owner set_limits/, () => ({ title: "You changed the rules.", detail: "They count from the next trade." })],
  [/^owner kill/, () => ({ title: "You ended it.", detail: "It can\u2019t open anything new." })],
  [/^owner unwind/, () => ({ title: "You took everything out.", detail: "The account is closed." })],
  [/^unwind \(stranger\)/, () => ({ title: "A passer-by closed it.", detail: "The money went back to you, less the thank-you fee." })],
  [/^open_loan/, () => ({ title: "You opened a loan.", detail: "It is held by this account." })],
  [/^close_loan/, () => ({ title: "You repaid the loan.", detail: "The XLM behind it went to your wallet." })],
  [/^recall_idle \(/, () => ({ title: "You called back the money it had lent out.", detail: "It is ready to use again." })],
  [/^adopt_loan/, () => ({ title: "You moved your loan in.", detail: "It is held by this account now." })],
  [/^refinance/, () => ({ title: "The loan moved to the newer pool.", detail: "It was one transaction." })],
];

const plainLabel = ({ label }: TxRecord): string => label.replace(/^\[paper\] /, "");

/** When the account closed, or null while it is open. */
export const closedAt = (txs: readonly TxRecord[]): number | null =>
  txs.find((tx) => tx.status === "SUCCESS" && /^(owner unwind|unwind \(stranger\))/.test(plainLabel(tx)))?.at ?? null;

/** What the owner, or a passer-by, did to the account. Trades and check-ins are not here. */
export function ownerActs(txs: readonly TxRecord[]): readonly Entry[] {
  const entries = [...txs].reverse().flatMap((tx): readonly Entry[] => {
    const label = plainLabel(tx);
    const words = OWNER_WORDS.find(([pattern]) => pattern.test(label))?.[1](label);
    if (!words) return [];
    const failed = tx.status === "FAILED" ? { detail: "It didn\u2019t go through." } : {};
    return [{ id: tx.hash, at: tx.at, kind: "owner", ...words, ...failed, decisions: [], tx }];
  });
  return entries.reduce(mergeSteps, []);
}

/** Setting up and taking everything out are several transactions in a row, and one act each. */
function mergeSteps(entries: readonly Entry[], entry: Entry): readonly Entry[] {
  const last = entries.at(-1);
  const before = entries.slice(0, -1);
  const follows = (first: string, second: string) => last?.title.startsWith(first) && entry.title.startsWith(second);
  if (follows("You set it up.", "You put in")) {
    return [...before, { ...entry, title: entry.title.replace("You put in", "You set it up with") }];
  }
  if (follows("You set it up", "You let it trade")) {
    const amount = /\$[\d.,]+\d/.exec(last!.title)?.[0];
    return [...before, { ...entry, detail: amount ? `${amount} in the account.` : entry.detail }];
  }
  if (follows("You ended it", "You took everything out")) return [...before, entry];
  return [...entries, entry];
}

/** Agent seconds as a clock, in the owner's own time zone. A fast clock needs seconds to tell two lines apart. */
export const clockTime = (at: number, seconds = false): string =>
  new Date(at * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}),
  });

export function dayName(at: number, now: number): string {
  const day = new Date(at * 1000);
  const days = Math.round((new Date(now * 1000).setHours(0, 0, 0, 0) - new Date(at * 1000).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/** How long ago in the owner's time. The practice clock runs faster than theirs. */
export function ago(at: number, now: number, clockSpeed: number): string {
  const seconds = Math.max(0, now - at) / clockSpeed;
  if (seconds < 20) return "just now";
  if (seconds < 90) return "a minute ago";
  if (seconds < 3_600) return `${Math.round(seconds / 60)} minutes ago`;
  return `at ${clockTime(at)}`;
}
