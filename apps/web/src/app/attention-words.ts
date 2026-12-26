import { usd } from "../lib/money";
import type { Account, Status } from "./account";
import { cashIn } from "./taking";

export interface AttentionWords {
  readonly title: string;
  readonly sub: string;
  /** The first sentence stands out. */
  readonly lead: string;
  readonly body: string;
  readonly again: string;
  /** Changing the rules cannot help with some of these. */
  readonly rules: boolean;
  readonly out: string;
}

const inMarket = ({ inMarket: amount }: Account, otherwise: string): string =>
  amount > 0 ? `${usd(amount)} of it is in the market with nobody watching.` : otherwise;

type Words = Pick<AttentionWords, "title" | "sub" | "lead" | "body"> & Partial<AttentionWords>;

const WORDS: Partial<Readonly<Record<Status, (account: Account, error: string | null) => Words>>> = {
  expired: (account) => ({
    title: "Its time is up.",
    sub: "The rules you set have ended, so it can\u2019t open anything new. Anyone can close the account.",
    lead: `You have ${usd(account.worth)}.`,
    body: `${inMarket(account, "None of it is in the market.")} Whoever closes it gets a ${usd(account.fee)} thank-you fee. The rest can only go to you.`,
    again: "Give it 30 more days",
  }),
  paused: (account) => ({
    title: "It lost sight of the price.",
    sub: "The price stopped updating, so it paused itself. Only you can let it go on.",
    lead: `You have ${usd(account.worth)}.`,
    body: account.inMarket > 0 ? `${usd(account.inMarket)} of it is in the market, and it can\u2019t sell while it is paused.` : "None of it is in the market.",
  }),
  error: (account, error) => ({
    title: "The agent stopped with an error.",
    sub: `Your money is still in the account. ${inMarket(account, "None of it is in the market.")}`,
    lead: "What it said:",
    body: `\u201c${(error ?? "Nothing.").slice(0, 200)}\u201d`,
    again: "Start it again",
    rules: false,
  }),
  "closing-only": (account) => ({
    title: "It can only sell now.",
    sub: `You have ${usd(account.worth)}. It hit its brake, and kept its bet to protect your loan.`,
    lead: `${usd(account.inMarket)} is in that bet.`,
    body: "It can\u2019t add to it until you let it.",
  }),
  ended: (account) => ({
    title: "You closed it, but the money isn\u2019t out yet.",
    sub: "Nothing new can open. One more step sends everything back to you.",
    lead: `${usd(cashIn(account))} is still in the account.`,
    body: account.inMarket > 0 ? `${usd(account.inMarket)} of it is in a trade that has to be sold first.` : "",
    again: "",
    rules: false,
    out: "Finish taking it out",
  }),
};

export function attentionWords(account: Account): AttentionWords | null {
  const words = WORDS[account.status]?.(account, account.row.agentError);
  if (!words) return null;
  return {
    again: "Let it trade again",
    rules: true,
    out: "Take the money out",
    ...words,
  };
}
