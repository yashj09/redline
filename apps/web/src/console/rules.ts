import type { LimitsPayload } from "../lib/api";
import { parseUsdcInputToTokenAmount, type DraftResponseView, type TokenAmount } from "../lib/wire";

export interface RuleValues {
  readonly deposit: string;
  readonly maxOrder: string;
  readonly maxPosition: string;
  readonly maxLeverage: string;
  readonly expiry: string;
  readonly checkIn: string;
  readonly fee: string;
  readonly maxDailyLoss: string;
  readonly maxDrawdown: string;
}

export type RuleName = keyof RuleValues;

export interface RuleField {
  readonly name: RuleName;
  readonly label: string;
  readonly unit: string;
  readonly help: string;
}

/** Who enforces a rule decides where it sits on the form. */
export const CONTRACT_RULES: readonly RuleField[] = [
  { name: "maxOrder", label: "Largest trade", unit: "USDC", help: "The red line. The contract refuses anything bigger." },
  { name: "maxPosition", label: "Most in the market", unit: "USDC", help: "All open trades on one side, added up." },
  { name: "maxLeverage", label: "Most leverage", unit: "x", help: "Trade size against the money behind it." },
];

export const SAFETY_RULES: readonly RuleField[] = [
  { name: "checkIn", label: "Check-in window", unit: "ledgers", help: "12 ledgers is about a minute." },
  { name: "fee", label: "Thank-you fee", unit: "USDC", help: "Goes to whoever closes a dead agent\u2019s account." },
  { name: "expiry", label: "Rules expire after", unit: "ledgers", help: "17,280 ledgers is about a day." },
];

export const BRAKE_RULES: readonly RuleField[] = [
  { name: "maxDailyLoss", label: "Daily loss", unit: "USDC", help: "Past this it only closes trades." },
  { name: "maxDrawdown", label: "Drop from its best", unit: "%", help: "Measured from the account\u2019s highest value." },
];

export const DEPOSIT: RuleField = {
  name: "deposit",
  label: "Deposit",
  unit: "USDC",
  help: "Moves into the contract when it is created.",
};

export const DEFAULT_RULES: RuleValues = {
  deposit: "20",
  maxOrder: "20",
  maxPosition: "20",
  maxLeverage: "5",
  expiry: "17280",
  checkIn: "12",
  fee: "0.1",
  maxDailyLoss: "0.5",
  maxDrawdown: "2.5",
};

// A loan-sized collateral swing would trip the trading loss limits before the hedge trigger.
const STRATEGY_RULES: Readonly<Record<string, Partial<RuleValues>>> = {
  hedge: { maxOrder: "100", maxPosition: "100", maxDailyLoss: "25", maxDrawdown: "25" },
};

/** Moves untouched defaults over to another strategy's defaults, and keeps what the owner typed. */
export function retarget(values: RuleValues, from: string, to: string): RuleValues {
  const before = { ...DEFAULT_RULES, ...STRATEGY_RULES[from] };
  const after = { ...DEFAULT_RULES, ...STRATEGY_RULES[to] };
  return Object.fromEntries(
    (Object.keys(after) as RuleName[]).map((name) => [name, values[name] === before[name] ? after[name] : values[name]]),
  ) as unknown as RuleValues;
}

export type RuleErrors = Partial<Record<RuleName, string>>;

export type CheckedRules =
  | { readonly ok: true; readonly limits: LimitsPayload; readonly deposit: string | null }
  | { readonly ok: false; readonly errors: RuleErrors };

export function checkRules(values: RuleValues): CheckedRules {
  const errors: RuleErrors = {};

  const usdc = (name: RuleName, zeroAllowed = false): bigint => {
    try {
      const amount = parseUsdcInputToTokenAmount(values[name]);
      if (amount <= 0n && !zeroAllowed) errors[name] = "Must be more than 0";
      return amount;
    } catch {
      errors[name] = "Enter an amount like 20 or 0.5";
      return 0n;
    }
  };
  const number = (name: RuleName, valid: (value: number) => boolean, message: string): number => {
    const value = Number(values[name]);
    if (values[name].trim() === "" || !Number.isFinite(value) || !valid(value)) errors[name] = message;
    return value;
  };

  const deposit = usdc("deposit", true);
  const maxOrder = usdc("maxOrder");
  const maxPosition = usdc("maxPosition");
  const fee = usdc("fee", true);
  const maxDailyLoss = usdc("maxDailyLoss");
  const leverage = number("maxLeverage", (x) => x > 0 && x <= 50, "Enter 1 to 50");
  const expiry = number("expiry", (n) => Number.isInteger(n) && n >= 20, "At least 20 ledgers");
  const checkIn = number("checkIn", (n) => Number.isInteger(n) && n >= 3, "At least 3 ledgers");
  const drawdown = number("maxDrawdown", (percent) => percent > 0 && percent <= 100, "Enter 0.1 to 100");
  if (!errors.maxOrder && !errors.maxPosition && maxOrder > maxPosition) {
    errors.maxOrder = "Can\u2019t be more than the most in the market";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    deposit: deposit > 0n ? deposit.toString() : null,
    limits: {
      maxOrderNotional: maxOrder.toString(),
      maxPositionNotional: maxPosition.toString(),
      maxLeverageBps: Math.round(leverage * 10_000),
      expiresInLedgers: expiry,
      heartbeatLedgers: checkIn,
      unwindBounty: fee.toString(),
      maxDailyLoss: maxDailyLoss.toString(),
      maxDrawdownBps: Math.round(drawdown * 100),
    },
  };
}

export function toInput(amount: TokenAmount): string {
  const fraction = (amount % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${amount / 10_000_000n}${fraction && `.${fraction}`}`;
}

export function rulesFromDraft({ deposit, limits }: DraftResponseView): RuleValues {
  return {
    deposit: toInput(deposit),
    maxOrder: toInput(limits.maxOrderNotional),
    maxPosition: toInput(limits.maxPositionNotional),
    maxLeverage: String(Number((limits.maxLeverageBps / 10_000).toFixed(4))),
    expiry: String(limits.expiresInLedgers),
    checkIn: String(limits.heartbeatLedgers),
    fee: toInput(limits.unwindBounty),
    maxDailyLoss: toInput(limits.maxDailyLoss),
    maxDrawdown: String(Number((limits.maxDrawdownBps / 100).toFixed(2))),
  };
}

/** The draft names its fields the way the API does. */
const DRAFT_LABELS: Readonly<Record<string, string>> = {
  strategyKind: "strategy",
  deposit: "deposit",
  maxOrderNotional: "largest trade",
  maxPositionNotional: "most in the market",
  maxLeverageBps: "most leverage",
  expiresInLedgers: "expiry",
  heartbeatLedgers: "check-in window",
  unwindBounty: "thank-you fee",
  maxDailyLoss: "daily loss",
  maxDrawdownBps: "drop from its best",
  includeLending: "lending",
  includeRefinancer: "refinancing",
};

export function describeDraft({ defaulted }: Pick<DraftResponseView, "defaulted">): {
  readonly fromYou: string;
  readonly defaults: string;
} {
  const names = Object.keys(DRAFT_LABELS);
  const list = (fields: readonly string[]) => fields.map((field) => DRAFT_LABELS[field] ?? field).join(", ") || "nothing";
  return { fromYou: list(names.filter((name) => !defaulted.includes(name))), defaults: list(defaulted) };
}
