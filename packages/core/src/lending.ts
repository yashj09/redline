// Pure lending health math, idle margin policy, and refinance plan (adapted from Portage, MIT).
import {
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  blendBorrowApr,
  type BlendReserve,
} from "./blend.js";
import {
  parseTokenAmount,
  type ContractId,
  type IdleSupply,
  type Intent,
  type LoanSnapshot,
  type Mandate,
  type Observation,
  type Price18,
  type TokenAmount,
  type Venue,
} from "./domain.js";
import { PRICE_SCALE } from "./prices/decimal.js";

export const FACTOR_UNIT = 10_000_000n;
export const IDLE_LIQUID_BUFFER = parseTokenAmount(10_000_000n); // 1.00 USDC
export const IDLE_MIN_SUPPLY = parseTokenAmount(10_000_000n); // 1.00 USDC

// Health factor scaled by 1e7 (10_000_000n = 1.0000000).
export function loanHealth7(
  loan: Pick<LoanSnapshot, "collateralAmount" | "debt" | "cFactor" | "lFactor">,
  collateralPrice18: Price18,
  debtPrice18: Price18 = PRICE_SCALE as Price18,
): bigint {
  if (loan.debt <= 0n) return 0n;
  const num =
    loan.collateralAmount *
    collateralPrice18 *
    BigInt(loan.cFactor) *
    BigInt(loan.lFactor);
  const den = loan.debt * debtPrice18 * FACTOR_UNIT;
  return num / den;
}

export function loanHealth(
  loan: Pick<LoanSnapshot, "collateralAmount" | "debt" | "cFactor" | "lFactor">,
  collateralPrice18: Price18,
  debtPrice18: Price18 = PRICE_SCALE as Price18,
): number {
  if (loan.debt <= 0n) return Number.POSITIVE_INFINITY;
  return Number(loanHealth7(loan, collateralPrice18, debtPrice18)) / Number(FACTOR_UNIT);
}

export function collateralValueUsdc(
  collateralAmount: TokenAmount,
  price18: Price18,
): TokenAmount {
  return parseTokenAmount((collateralAmount * price18) / PRICE_SCALE);
}

export function loanNetValueUsdc(
  loan: Pick<LoanSnapshot, "collateralAmount" | "debt">,
  price18: Price18,
): TokenAmount {
  return parseTokenAmount(collateralValueUsdc(loan.collateralAmount, price18) - loan.debt);
}

export interface IdlePolicyOptions {
  readonly liquidBuffer?: TokenAmount;
  readonly minSupply?: TokenAmount;
  readonly preferredPool?: ContractId;
}

export interface IdlePolicyDecision {
  readonly intent: Extract<Intent, { kind: "supply-idle" }>;
  readonly rationale: string;
}

export interface IdleRecallDecision {
  readonly intent: Extract<Intent, { kind: "recall-idle" }>;
  readonly rationale: string;
}

export function evaluateIdlePolicy(
  mandate: Mandate,
  obs: Observation,
  idleBalance: TokenAmount,
  strategyIntent: Intent,
  options: IdlePolicyOptions = {},
): IdlePolicyDecision | null {
  if (mandate.lifecycle !== "Active") return null;
  if (obs.mode !== "Normal") return null;
  if (obs.positions.length > 0) return null;
  if (strategyIntent.kind !== "hold") return null;

  const lendingVenues = mandate.limits.venues.filter(
    (v): v is Extract<Venue, { kind: "lending" }> => v.kind === "lending",
  );
  if (lendingVenues.length === 0) return null;

  const pool =
    options.preferredPool && lendingVenues.some((v) => v.pool === options.preferredPool)
      ? options.preferredPool
      : lendingVenues[0]!.pool;

  const buffer = options.liquidBuffer ?? IDLE_LIQUID_BUFFER;
  const minSupply = options.minSupply ?? IDLE_MIN_SUPPLY;
  const excess = idleBalance - buffer;
  if (excess < minSupply) return null;

  return {
    intent: {
      kind: "supply-idle",
      pool,
      amount: parseTokenAmount(excess),
    },
    rationale: `supply ${(Number(excess) / 1e7).toFixed(2)} USDC idle margin to ${pool.slice(0, 6)}… (buffer ${(Number(buffer) / 1e7).toFixed(2)} USDC)`,
  };
}

/** A decrease escrows an exec fee, so a drained Mandate must bring some supply home before it can close. */
export function recallForReduce(
  idleBalance: TokenAmount,
  idleSupplies: readonly IdleSupply[],
  execFee: TokenAmount,
): IdleRecallDecision | null {
  if (idleBalance >= execFee) return null;
  const source = idleSupplies.find((s) => idleBalance + s.amount >= execFee);
  if (!source) return null;
  const amount = source.amount < IDLE_LIQUID_BUFFER ? source.amount : IDLE_LIQUID_BUFFER;
  return {
    intent: { kind: "recall-idle", pool: source.pool, amount },
    rationale: `recall ${(Number(amount) / 1e7).toFixed(2)} USDC to pay the exec fee before closing`,
  };
}

export interface RefinancePlanInput {
  readonly fromPool: ContractId;
  readonly toPool: ContractId;
  readonly receiver: ContractId;
  readonly loan: LoanSnapshot;
  readonly sourceDebtReserve: Pick<BlendReserve, "config" | "data">;
  readonly destDebtReserve: Pick<BlendReserve, "config" | "data">;
  readonly destCollateralReserve: Pick<BlendReserve, "config" | "data">;
  readonly feedPrice18: Price18;
  readonly blendOraclePrice18: Price18;
}

export interface RefinancePlan {
  readonly fromPool: ContractId;
  readonly toPool: ContractId;
  readonly receiver: ContractId;
  readonly supportedRoute: boolean;
  readonly collateralAsset: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debtAmount: TokenAmount;
  readonly sourceBorrowApr7: bigint;
  readonly destBorrowApr7: bigint;
  readonly aprDeltaBps: number;
  readonly destinationCostsMore: boolean;
  readonly healthFeed: { readonly before: number; readonly after: number };
  readonly healthBlend: { readonly before: number; readonly after: number };
}

export function buildRefinancePlan(input: RefinancePlanInput): RefinancePlan {
  const sourceBorrowApr7 = blendBorrowApr(input.sourceDebtReserve);
  const destBorrowApr7 = blendBorrowApr(input.destDebtReserve);
  // 7dp APR -> bps: 1% = 100_000 (7dp) = 100 bps => divide by 1_000.
  const aprDeltaBps = Number((destBorrowApr7 - sourceBorrowApr7) / 1_000n);
  const destLoan: LoanSnapshot = {
    ...input.loan,
    pool: input.toPool,
    cFactor: input.destCollateralReserve.config.c_factor,
    lFactor: input.destDebtReserve.config.l_factor,
  };

  return {
    fromPool: input.fromPool,
    toPool: input.toPool,
    receiver: input.receiver,
    supportedRoute: input.fromPool === BLEND_V2_POOL && input.toPool === BLEND_V2_1_POOL,
    collateralAsset: input.loan.collateral,
    collateralAmount: input.loan.collateralAmount,
    debtAmount: input.loan.debt,
    sourceBorrowApr7,
    destBorrowApr7,
    aprDeltaBps,
    destinationCostsMore: destBorrowApr7 > sourceBorrowApr7,
    healthFeed: {
      before: loanHealth(input.loan, input.feedPrice18),
      after: loanHealth(destLoan, input.feedPrice18),
    },
    healthBlend: {
      before: loanHealth(input.loan, input.blendOraclePrice18),
      after: loanHealth(destLoan, input.blendOraclePrice18),
    },
  };
}

export function apr7ToPercent(apr7: bigint): number {
  return Number(apr7) / 100_000;
}

export const ADOPT_MIN_DEBT_BUFFER = parseTokenAmount(100_000n); // 0.01 USDC

export function computeAdoptDebtLimit(debt: TokenAmount): TokenAmount {
  const proportional = debt / 1_000n;
  const buffer = proportional > ADOPT_MIN_DEBT_BUFFER ? proportional : ADOPT_MIN_DEBT_BUFFER;
  return parseTokenAmount(debt + buffer);
}

export interface AdoptPlanInput {
  readonly loan: LoanSnapshot;
  readonly toPool?: ContractId;
  readonly sourceDebtReserve: Pick<BlendReserve, "config" | "data">;
  readonly destDebtReserve: Pick<BlendReserve, "config" | "data">;
  readonly destCollateralReserve: Pick<BlendReserve, "config" | "data">;
  readonly destAvailableUsdc: TokenAmount;
  readonly feedPrice18: Price18;
  readonly blendOraclePrice18: Price18;
}

export interface AdoptPlan {
  readonly fromPool: ContractId;
  readonly toPool: ContractId;
  readonly collateralAsset: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debtAmount: TokenAmount;
  readonly debtLimit: TokenAmount;
  readonly destAvailableUsdc: TokenAmount;
  readonly hasLiquidity: boolean;
  readonly sourceBorrowApr7: bigint;
  readonly destBorrowApr7: bigint;
  readonly aprDeltaBps: number;
  readonly destinationCostsMore: boolean;
  readonly healthFeed: { readonly before: number; readonly after: number };
  readonly healthBlend: { readonly before: number; readonly after: number };
  readonly canExecute: boolean;
  readonly reason?: string;
}

export function buildAdoptPlan(input: AdoptPlanInput): AdoptPlan {
  const fromPool = input.loan.pool;
  const toPool =
    input.toPool ?? (fromPool === BLEND_V2_POOL ? BLEND_V2_1_POOL : BLEND_V2_POOL);
  const debtLimit = computeAdoptDebtLimit(input.loan.debt);
  const sourceBorrowApr7 = blendBorrowApr(input.sourceDebtReserve);
  const destBorrowApr7 = blendBorrowApr(input.destDebtReserve);
  const aprDeltaBps = Number((destBorrowApr7 - sourceBorrowApr7) / 1_000n);
  const destLoan: LoanSnapshot = {
    ...input.loan,
    pool: toPool,
    debt: debtLimit,
    cFactor: input.destCollateralReserve.config.c_factor,
    lFactor: input.destDebtReserve.config.l_factor,
  };
  const healthFeed = {
    before: loanHealth(input.loan, input.feedPrice18),
    after: loanHealth(destLoan, input.feedPrice18),
  };
  const healthBlend = {
    before: loanHealth(input.loan, input.blendOraclePrice18),
    after: loanHealth(destLoan, input.blendOraclePrice18),
  };
  const hasLiquidity = input.destAvailableUsdc >= debtLimit;

  let canExecute = true;
  let reason: string | undefined;
  if (fromPool === toPool) {
    canExecute = false;
    reason = "Destination pool must differ from source pool";
  } else if (!input.destDebtReserve.config.enabled || !input.destCollateralReserve.config.enabled) {
    canExecute = false;
    reason = "Destination pool reserve is disabled";
  } else if (!hasLiquidity) {
    canExecute = false;
    reason = "Destination pool does not have enough USDC liquidity for the flash loan";
  } else if (healthBlend.after <= 1.0) {
    canExecute = false;
    reason = "Destination pool health factor would be at or below 1.0";
  }

  return {
    fromPool,
    toPool,
    collateralAsset: input.loan.collateral,
    collateralAmount: input.loan.collateralAmount,
    debtAmount: input.loan.debt,
    debtLimit,
    destAvailableUsdc: input.destAvailableUsdc,
    hasLiquidity,
    sourceBorrowApr7,
    destBorrowApr7,
    aprDeltaBps,
    destinationCostsMore: destBorrowApr7 > sourceBorrowApr7,
    healthFeed,
    healthBlend,
    canExecute,
    ...(reason ? { reason } : {}),
  };
}
