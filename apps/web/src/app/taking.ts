import { usd } from "../lib/money";
import { tokenAmountToNumber } from "../lib/units";
import type { ContractId } from "../lib/wire";
import type { Account } from "./account";
import { xlm } from "./loan-words";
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
    lead: amount === 0 ? "Nothing leaves yet." : inMarket > 0 ? `The open ${usd(inMarket)} trade stays open.` : "The rest stays with the agent.",
    body: [
      inMarket > 0 ? `The ${usd(behind)} behind it can\u2019t leave until it is sold.` : "",
      lent > 0 ? `${usd(lent)} is lent out, and has to be called back first.` : "",
    ].filter(Boolean).join(" "),
    confirm: [`${usd(cash - amount)} stays with the agent, under the same rules.`],
  };
}

/** What closing it as a passer-by costs and does, one sentence each. */
export function asPasserBy(account: Account): readonly string[] {
  const { inMarket, fee } = account;
  const { amount, confirm } = offer(account, "all");
  return [
    ...(inMarket > 0 ? [`First it sells the open ${usd(inMarket)} trade at the next signed price.`] : []),
    `The ${usd(fee)} fee goes to the passer-by, a new testnet account this page makes for it. You don\u2019t get that back.`,
    `About ${usd(Math.max(0, cents(amount - fee)))} goes to your wallet.`,
    ...confirm.slice(inMarket > 0 ? 1 : 0),
  ];
}

/** What the owner says yes to. It holds whatever the agent does meanwhile, or it does not happen. */
export interface Deal {
  readonly id: ContractId;
  readonly choice: Choice;
  /** Closing the account sells an open trade first. */
  readonly sells: boolean;
  readonly loan: Taking["loan"];
}

export function dealOf(account: Account, chosen: Choice | null): Deal {
  const { all, amount, loan } = offer(account, chosen);
  return { id: account.id, choice: all ? "all" : amount, sells: all && account.inMarket > 0, loan };
}

/** Why a deal can no longer happen the way it was agreed. Null while it can. */
export function whyOff({ id, choice, sells, loan }: Deal, account: Account): string | null {
  const { status, row, free, inMarket, lent } = account;
  if (account.id !== id) return "This is another agent now.";
  if (status === "closed") return "This account has closed. What was in it went to your wallet.";
  if (choice !== "all") {
    if (row.lifecycle === "Killed") return "The account is closing now, so a part of it can\u2019t leave by itself any more.";
    if (choice <= free + 0.001) return null;
    return `Only ${usd(free)} can leave now${inMarket > 0 ? ", because a trade is open" : lent > 0 ? ", because the rest is lent out" : ""}.`;
  }
  if (inMarket > 0 && !sells) return `It opened a ${usd(inMarket)} trade, so taking everything would sell that first.`;
  return offer(account, "all").loan === loan ? null : "Closing the account would now do something else with its loan.";
}
