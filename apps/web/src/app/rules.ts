import type { LimitChangesPayload, LimitsPayload } from "../lib/api";
import { shortUsd, usd } from "../lib/money";
import { tokenAmountToNumber } from "../lib/units";
import type { DraftResponseView, TokenAmount } from "../lib/wire";
import type { Account } from "./account";

/** The strategy that guards a loan. It does nothing without one. */
export const GUARD = "hedge";

const LEDGER_SECONDS = 5;
const LEDGERS_PER_DAY = 17_280;
export const ledgersIn = (days: number): number => Math.round(days * LEDGERS_PER_DAY);
const BPS = 10_000;

/** A strategy opens trades of this size, or of the limit when that is smaller. */
export const TRADE_SIZE = 10;
/** Below this a strategy cannot pay for a trade: 3 dollars behind it and three order fees. */
export const LEAST_TO_TRADE = 3.03;

/** What the owner decides, in dollars. */
export interface Rules {
  readonly limit: number;
  readonly strategy: string;
  /** Loss at which the Agent brakes itself. */
  readonly brake: number;
  readonly leverage: number;
  /** Seconds of silence before anyone may close the account. */
  readonly silence: number;
  readonly fee: number;
  readonly days: number;
  readonly lending: boolean;
  readonly refinancing: boolean;
}

export interface Draft extends Rules {
  readonly deposit: number;
}

export const NEW_DRAFT: Draft = {
  limit: 20,
  strategy: "trend",
  deposit: 20,
  brake: 0.5,
  leverage: 5,
  silence: 60,
  fee: 0.1,
  days: 30,
  lending: true,
  refinancing: true,
};

/** A loan is worth far more than one trade, so its ordinary moves need a wider brake. */
export const GUARD_DRAFT: Draft = { ...NEW_DRAFT, strategy: GUARD, limit: 100, brake: 25 };

export const cents = (amount: number): number => Math.round(amount * 100) / 100;

export const toTokens = (dollars: number): TokenAmount =>
  (BigInt(Math.round(dollars * 100)) * 100_000n) as TokenAmount;

/** Takes the separators out of "1,000,000", and leaves "1,5" as it is. */
const ungrouped = (text: string): string => (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text) ? text.replaceAll(",", "") : text);

/** What the owner typed, or null when it is not an amount. */
export function readAmount(typed: string): number | null {
  const text = ungrouped(typed.trim().replace(/^\$/, ""));
  return /^(\d+\.?\d*|\.\d+)$/.test(text) ? cents(Number(text)) : null;
}

/** The Agent also brakes on a share of the most the account was worth. One number sets both. */
function drawdownFor(brake: number, worth: number): number {
  if (worth <= 0) return BPS;
  return Math.min(BPS, Math.max(1, Math.ceil((brake / worth) * BPS - 1e-9)));
}

/** Lending needs the real Blend pools, so practice leaves it out. */
export function limitsOf(draft: Draft, live: boolean): LimitsPayload {
  const lending = live && draft.lending;
  const line = toTokens(draft.limit).toString();
  return {
    maxOrderNotional: line,
    maxPositionNotional: line,
    maxLeverageBps: Math.round(draft.leverage * BPS),
    expiresInLedgers: ledgersIn(draft.days),
    heartbeatLedgers: Math.round(draft.silence / LEDGER_SECONDS),
    unwindBounty: toTokens(draft.fee).toString(),
    maxDailyLoss: toTokens(draft.brake).toString(),
    maxDrawdownBps: drawdownFor(draft.brake, draft.deposit),
    includeLending: lending,
    includeRefinancer: lending && draft.refinancing,
  };
}

/** Only what the owner changed, so that saving never moves a rule they did not touch. */
export function changesBetween(before: Rules, after: Rules, worth: number): LimitChangesPayload {
  const line = toTokens(after.limit).toString();
  return {
    ...(after.limit !== before.limit ? { maxOrderNotional: line, maxPositionNotional: line } : {}),
    ...(after.leverage !== before.leverage ? { maxLeverageBps: Math.round(after.leverage * BPS) } : {}),
    ...(after.brake !== before.brake
      ? { maxDailyLoss: toTokens(after.brake).toString(), maxDrawdownBps: drawdownFor(after.brake, worth) }
      : {}),
    ...(after.days !== before.days ? { expiresInLedgers: ledgersIn(after.days) } : {}),
  };
}

/** What the agent works under. One whose time is up has no days left, so this holds what it gets when it goes on. */
export function rulesOf({ row, status, limit, brakeSetAt, daysLeft, fee }: Account): Rules {
  return {
    limit,
    strategy: row.strategyKind,
    brake: brakeSetAt,
    leverage: row.limits.maxLeverageBps / BPS,
    silence: row.limits.heartbeatLedgers * LEDGER_SECONDS,
    fee,
    days: status === "expired" ? NEW_DRAFT.days : Math.max(1, Math.ceil(daysLeft)),
    lending: row.lending.enabled,
    refinancing: row.lending.refinancerEnabled,
  };
}

export function draftFromWords({ strategyKind, deposit, limits }: DraftResponseView): Draft {
  const share = (tokenAmountToNumber(deposit) * limits.maxDrawdownBps) / BPS;
  const loss = tokenAmountToNumber(limits.maxDailyLoss);
  return {
    limit: cents(tokenAmountToNumber(limits.maxPositionNotional)),
    strategy: strategyKind,
    deposit: cents(tokenAmountToNumber(deposit)),
    // The draft has two brakes. The first one to trip is the one the owner should read.
    brake: cents(share > 0 ? Math.min(loss, share) : loss),
    leverage: limits.maxLeverageBps / BPS,
    silence: limits.heartbeatLedgers * LEDGER_SECONDS,
    fee: cents(tokenAmountToNumber(limits.unwindBounty)),
    days: Math.max(1, Math.round(limits.expiresInLedgers / LEDGERS_PER_DAY)),
    lending: limits.includeLending ?? NEW_DRAFT.lending,
    refinancing: limits.includeRefinancer ?? NEW_DRAFT.refinancing,
  };
}

/** What still stands between this deposit and a trade. Null when nothing does. */
export function depositProblem(deposit: number | null, wallet: number | null): string | null {
  if (deposit === null) return "Type an amount, like 20 or 12.50.";
  if (wallet !== null && deposit > wallet) return `Your wallet has ${usd(wallet)}. Put in that much or less.`;
  return null;
}

/** The fee comes out of the account, so one as large as the deposit would leave the owner nothing. */
export function feeProblem(fee: number, deposit: number): string | null {
  if (deposit === 0 || fee < deposit) return null;
  return `The ${usd(fee)} thank-you fee would take everything you put in. Make it less than ${usd(deposit)}.`;
}

export interface FinerRule {
  readonly name: "brake" | "leverage" | "silence" | "fee" | "days";
  readonly label: string;
  readonly before?: string;
  readonly after?: string;
  readonly min: number;
  readonly max: number;
  readonly whole: boolean;
  /** Fixed once the contract is made. */
  readonly fixed: boolean;
}

export const FINER_RULES: readonly FinerRule[] = [
  { name: "brake", label: "Brake at a loss of", before: "$", min: 0.01, max: 1_000_000, whole: false, fixed: false },
  { name: "leverage", label: "Most in the market for each $1 behind it", before: "$", min: 1, max: 50, whole: false, fixed: false },
  { name: "days", label: "Ends after", after: "days", min: 1, max: 365, whole: true, fixed: false },
  { name: "silence", label: "Silence before anyone can close it", after: "s", min: 15, max: 3_600, whole: true, fixed: true },
  { name: "fee", label: "Thank-you fee for closing it", before: "$", min: 0, max: 1_000, whole: false, fixed: true },
];

export function readFinerRule(rule: FinerRule, typed: string): number | string {
  const value = Number(ungrouped(typed.trim()));
  const named = (amount: number) => (rule.before === "$" ? shortUsd(amount) : amount.toLocaleString("en-US"));
  if (typed.trim() === "" || !Number.isFinite(value) || (rule.whole && !Number.isInteger(value))) {
    return rule.whole ? "Type a whole number." : "Type a number.";
  }
  if (value < rule.min) return `At least ${named(rule.min)}.`;
  if (value > rule.max) return `At most ${named(rule.max)}.`;
  return value;
}
