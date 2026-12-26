import { usd } from "../stage/money";
import type { Account } from "./account";

export interface Taking {
  readonly amount: number;
  /** Everything, which also closes the account. */
  readonly all: boolean;
  readonly lead: string;
  readonly body: string;
  /** What the owner agrees to, one sentence each. */
  readonly confirm: readonly string[];
}

const SUGGESTED = 10;

/** What the page suggests before the owner picks. An agent that needs you is usually being closed. */
function suggestion({ free, inMarket, lent, needsYou }: Account): Choice {
  if (needsYou || (inMarket === 0 && lent === 0)) return "all";
  return Math.min(SUGGESTED, Math.floor(free));
}

/** `all` stays everything while the price moves what everything is worth. */
export type Choice = number | "all";

export const choiceOf = (amount: number, { worth }: Account): Choice => (amount >= worth - 0.004 ? "all" : amount);

/** Turns a choice into what will really happen. Between what is free and everything, only everything works. */
export function offer(account: Account, chosen: Choice | null): Taking {
  const { worth, free, inMarket, lent, row } = account;
  const wanted = row.lifecycle === "Killed" ? "all" : (chosen ?? suggestion(account));
  const all = wanted === "all";
  const amount = all ? worth : Math.min(free, Math.max(0, wanted));
  const loan = row.lending.loan !== null;

  if (all) {
    return {
      amount,
      all,
      lead: inMarket > 0 ? `It sells the open ${usd(inMarket)} trade first.` : "Nothing is in the market.",
      body: [
        inMarket > 0 ? "That needs a fresh signed price, so you may get a few cents more or less." : "You get exactly this.",
        lent > 0 ? `The ${usd(lent)} it lent out comes back too.` : "",
        loan ? "The loan is repaid first, as far as the cash goes." : "",
      ].filter(Boolean).join(" "),
      confirm: [
        ...(inMarket > 0
          ? [`First it sells the open ${usd(inMarket)} trade at the next signed price. A trade can\u2019t be sold in its first 30 seconds, so this may wait for that.`]
          : []),
        "The account closes for good. To trade again, you set up a new agent.",
      ],
    };
  }

  const behind = Math.max(0, worth - free - lent);
  return {
    amount,
    all,
    lead: amount === 0 ? "Nothing leaves yet." : inMarket > 0 ? `The open ${usd(inMarket)} trade stays open.` : "The agent carries on.",
    body: [
      inMarket > 0 ? `The ${usd(behind)} behind it can\u2019t leave until it is sold.` : "",
      lent > 0 ? `${usd(lent)} is lent out, and has to be called back first.` : "",
    ].filter(Boolean).join(" "),
    confirm: [`The agent carries on with ${usd(worth - amount)}, under the same rules.`],
  };
}
