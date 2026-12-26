import type { StrategyOption, TxRecord } from "../lib/wire";
import { usd } from "../stage/money";
import type { Account, Accounts } from "./account";
import type { AgentLog } from "./agent-log";
import { historyOf } from "./history/history";
import { ago } from "./history/history-words";
import { cents, LEAST_TO_TRADE } from "./rules";
import { cannotPractise, wordsFor } from "./strategy-words";

const total = (accounts: readonly Account[], of: (account: Account) => number): number =>
  cents(accounts.reduce((sum, account) => sum + of(account), 0));

const COUNT: readonly string[] = ["no", "one", "two", "three", "four", "five"];

/** Set up, but never funded, or emptied while it was stopped. */
export const isEmpty = ({ status, worth }: Account): boolean => status === "stopped" && worth < 0.01;

export function nameOf({ row, nth }: Account, options: readonly StrategyOption[]): string {
  const { name } = wordsFor(row.strategyKind, options);
  return nth > 1 ? `${name} ${nth}` : name;
}

/** A stopped agent cannot sell, so a trade it still holds is the owner's to deal with. */
const waitsForOwner = ({ needsYou, status, inMarket }: Account): boolean =>
  needsYou || (status === "stopped" && inMarket > 0);

/** Home's headline, a sentence to a line. It counts every open agent, even while the page still shows a closed one. */
export function homeTitle({ current: chosen, open }: Accounts): readonly string[] {
  const current = chosen?.status === "closed" ? (open[0] ?? chosen) : chosen;
  if (!current) return ["Your agent is closed."];
  if (current.status === "closed") {
    return ["Your agent is closed.", ...(current.row.lending.loan ? ["Its loan is still open."] : [])];
  }
  const worth = `You have ${usd(total(open, (account) => account.worth))}.`;
  if (open.length > 1) {
    const waiting = open.filter(waitsForOwner).length;
    if (waiting === 0) return [worth, "Nothing needs you."];
    return [worth, waiting === 1 ? "One needs you." : `${waiting} need you.`];
  }
  if (isEmpty(current)) return ["This agent has no money yet."];
  switch (current.status) {
    case "stopped":
      return ["Stopped.", worth];
    case "closing-only":
      return [worth, "It is selling."];
    default:
      return [worth, "Nothing needs you."];
  }
}

export function resultWords(accounts: readonly Account[]): string {
  if (accounts.length === 0) return "What was left went back to your wallet.";
  const result = total(accounts, (account) => account.result);
  const across = accounts.length > 1 ? ` across ${COUNT[accounts.length] ?? accounts.length} agents` : "";
  if (result === 0) return `No gain and no loss yet${across}.`;
  return `${result > 0 ? "Up" : "Down"} ${usd(result)}${across} since you started ${accounts.length > 1 ? "them" : "it"}.`;
}

/** What is in the market, and what may still go in. */
export function accountCaption({ status, inMarket, room, limit, worth }: Account): string {
  if (inMarket > 0) {
    if (status === "stopped") return `${usd(inMarket)} still in the market. It can\u2019t sell until you start it again.`;
    if (room < 0) return `${usd(inMarket)} in the market, over your new line. It can only sell.`;
    return `${usd(inMarket)} in the market. ${status === "closing-only" ? "It can only sell." : `${usd(room)} of room left.`}`;
  }
  if (status === "closed") return "Nothing left in it.";
  if (worth < LEAST_TO_TRADE) return `Nothing in the market. It needs about ${usd(LEAST_TO_TRADE)} to trade.`;
  return status === "stopped" ? "Nothing in the market." : `Nothing in the market. ${usd(limit)} of room.`;
}

export interface LastWords {
  readonly when: string;
  readonly title: string;
  readonly detail: string;
  readonly refused: boolean;
}

const RECENT_ACTS = 40;

export function lastWords(
  account: Account,
  log: AgentLog,
  txs: readonly TxRecord[],
  now: number,
  clockSpeed: number,
  options: readonly StrategyOption[],
  live: boolean,
): LastWords {
  if (!live && cannotPractise(account.row.strategyKind) && account.status === "trading" && account.inMarket === 0) {
    return {
      when: "Now",
      title: "It can\u2019t trade in practice.",
      detail: "It needs real payments between traders, and practice has none. To see trades here, change how it trades.",
      refused: false,
    };
  }
  const mine = txs.filter(({ mandateId }) => mandateId === account.id);
  const entries = historyOf({ acts: log.acts.slice(-RECENT_ACTS), idle: [] }, mine, now)[0]?.entries ?? [];
  const last = entries.find(({ kind }) => kind !== "owner" || account.status !== "trading");
  if (!last) {
    return { when: "Now", title: "Reading the market.", detail: wordsFor(account.row.strategyKind, options).line, refused: false };
  }
  const who = last.kind === "owner" ? "The last thing that happened" : "The last thing it did";
  return { when: `${who}, ${ago(last.at, now, clockSpeed)}`, title: last.title, detail: last.detail, refused: last.kind === "refused" };
}
