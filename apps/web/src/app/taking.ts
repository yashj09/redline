import { usd } from "../stage/money";
import { tokenAmountToNumber } from "../lib/wire";
import type { Account } from "./account";
import { xlm } from "./loan/loan-words";
import { cents } from "./rules";

export interface Taking {
  readonly amount: number;
  /** Everything, which also closes the account. */
  readonly all: boolean;
  readonly lead: string;
  readonly body: string;
  /** What closing the account does to its loan. Null when there is none, or when the account stays open. */
  readonly loan: "repaid" | "open" | null;
  /** What the owner agrees to, one sentence each. */
  readonly confirm: readonly string[];
}

const SUGGESTED = 10;

/** Dollars in the account. What an account with a loan is worth also counts the XLM behind it, less the debt. */
export function cashIn({ worth, row }: Pick<Account, "worth" | "row">): number {
  const { loan } = row.lending;
  // Without a price, the Agent leaves the loan out of the worth altogether.
  if (!loan || loan.collateralDeltaUsdc === null) return worth;
  return cents((Number(row.equity) - Number(loan.collateralDeltaUsdc) + Number(loan.debt)) / 1e7);
}

/** The contract holds back the closing fee, repays the loan if the rest covers all of it, and pays out what is left. */
function closingWithLoan(account: Account): Pick<Taking, "amount" | "loan" | "body" | "confirm"> | null {
  const { loan } = account.row.lending;
  if (!loan) return null;
  const cash = cashIn(account);
  const debt = cents(tokenAmountToNumber(loan.debt));
  const forLoan = Math.max(0, cash - account.fee);
  const behind = xlm(loan.collateralAmount);
  if (forLoan >= debt) {
    return {
      amount: cents(cash - debt),
      loan: "repaid",
      body: `The ${usd(debt)} loan is repaid first, and the ${behind} behind it comes back to you too.`,
      confirm: [`The loan is repaid, and the ${behind} behind it goes to your wallet.`],
    };
  }
  const owed = usd(cents(debt - forLoan));
  return {
    amount: Math.min(account.fee, cash),
    loan: "open",
    body: `The cash goes to the ${usd(debt)} loan first, and about ${owed} of it stays open. The ${behind} behind it stays locked until you repay that.`,
    confirm: [`The loan stays open. You will still owe about ${owed}, and you get the ${behind} back once you repay it.`],
  };
}

/** What the page suggests before the owner picks. An agent that needs you is usually being closed. */
function suggestion({ free, inMarket, lent, needsYou, row }: Account): Choice {
  if (!row.lending.loan && (needsYou || (inMarket === 0 && lent === 0))) return "all";
  return Math.min(SUGGESTED, Math.floor(free));
}

/** `all` stays everything while the price moves what everything is worth. */
export type Choice = number | "all";

/** With a loan, closing the account pays out less than taking its cash, so no amount means everything. */
export const choiceOf = (amount: number, { worth, row }: Account): Choice =>
  !row.lending.loan && amount >= worth - 0.004 ? "all" : amount;

/** Turns a choice into what will really happen. Between what is free and everything, only everything works. */
export function offer(account: Account, chosen: Choice | null): Taking {
  const { free, inMarket, lent, row } = account;
  const cash = cashIn(account);
  const wanted = row.lifecycle === "Killed" ? "all" : (chosen ?? suggestion(account));

  if (wanted === "all") {
    const closing = closingWithLoan(account);
    return {
      amount: closing?.amount ?? cash,
      all: true,
      loan: closing?.loan ?? null,
      lead: inMarket > 0 ? `It sells the open ${usd(inMarket)} trade first.` : "Nothing is in the market.",
      body: [
        inMarket > 0 ? "That needs a fresh signed price, so you may get a few cents more or less." : closing ? "" : "You get exactly this.",
        lent > 0 ? `The ${usd(lent)} it lent out comes back too.` : "",
        closing?.body,
      ].filter(Boolean).join(" "),
      confirm: [
        ...(inMarket > 0
          ? [`First it sells the open ${usd(inMarket)} trade at the next signed price. A trade can\u2019t be sold in its first 30 seconds, so this may wait for that.`]
          : []),
        ...(closing?.confirm ?? []),
        "The account closes for good. To trade again, you set up a new agent.",
      ],
    };
  }

  const amount = Math.min(free, Math.max(0, wanted));
  const behind = Math.max(0, cash - free - lent);
  return {
    amount,
    all: false,
    loan: null,
    lead: amount === 0 ? "Nothing leaves yet." : inMarket > 0 ? `The open ${usd(inMarket)} trade stays open.` : "The agent carries on.",
    body: [
      inMarket > 0 ? `The ${usd(behind)} behind it can\u2019t leave until it is sold.` : "",
      lent > 0 ? `${usd(lent)} is lent out, and has to be called back first.` : "",
    ].filter(Boolean).join(" "),
    confirm: [`The agent carries on with ${usd(cash - amount)}, under the same rules.`],
  };
}
