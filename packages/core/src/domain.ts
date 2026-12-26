import { StrKey } from "@stellar/stellar-sdk";

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

export type AccountId = Brand<string, "AccountId">;
export type ContractId = Brand<string, "ContractId">;
export type Address = AccountId | ContractId;
export type TokenAmount = Brand<bigint, "TokenAmount">;
export type Price18 = Brand<bigint, "Price18">;
export type Ratio18 = Brand<bigint, "Ratio18">;
export type Bps = Brand<number, "Bps">;
export type LedgerSeq = Brand<number, "LedgerSeq">;
export type UnixSeconds = Brand<number, "UnixSeconds">;
export type FeedId = Brand<string, "FeedId">;
export type StrategyId = Brand<string, "StrategyId">;
export type TxHash = Brand<string, "TxHash">;

const MIN_I128 = -(1n << 127n);
const MAX_I128 = (1n << 127n) - 1n;
const MAX_U32 = 0xffff_ffff;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const FEED_ID_RE = /^0003[0-9a-f]{60}$/;
const STRATEGY_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const INT_STR_RE = /^-?\d+$/;

function parseBigIntInput(raw: bigint | string | number, name: string): bigint {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw)) {
      throw new RangeError(`${name} must be a safe integer, got ${raw}`);
    }
    return BigInt(raw);
  }
  if (typeof raw === "string") {
    if (!INT_STR_RE.test(raw)) {
      throw new TypeError(`${name} must be a base-10 integer string, got "${raw}"`);
    }
    return BigInt(raw);
  }
  throw new TypeError(`${name} must be bigint, string, or safe integer`);
}

export function parseAccountId(raw: string): AccountId {
  if (!StrKey.isValidEd25519PublicKey(raw)) {
    throw new TypeError(`Invalid Stellar AccountId: "${raw}"`);
  }
  return raw as AccountId;
}

export function parseContractId(raw: string): ContractId {
  if (!StrKey.isValidContract(raw)) {
    throw new TypeError(`Invalid Stellar ContractId: "${raw}"`);
  }
  return raw as ContractId;
}

export function parseAddress(raw: string): Address {
  if (StrKey.isValidEd25519PublicKey(raw)) return raw as AccountId;
  if (StrKey.isValidContract(raw)) return raw as ContractId;
  throw new TypeError(`Invalid Stellar Address: "${raw}"`);
}

export function parseTokenAmount(raw: bigint | string | number): TokenAmount {
  const value = parseBigIntInput(raw, "TokenAmount");
  if (value < MIN_I128 || value > MAX_I128) {
    throw new RangeError(`TokenAmount out of i128 range: ${value}`);
  }
  return value as TokenAmount;
}

export function parsePrice18(raw: bigint | string | number): Price18 {
  const value = parseBigIntInput(raw, "Price18");
  if (value <= 0n || value > MAX_I128) {
    throw new RangeError(`Price18 must be positive and within i128 range: ${value}`);
  }
  return value as Price18;
}

export function parseRatio18(raw: bigint | string | number): Ratio18 {
  const value = parseBigIntInput(raw, "Ratio18");
  if (value < MIN_I128 || value > MAX_I128) {
    throw new RangeError(`Ratio18 out of i128 range: ${value}`);
  }
  return value as Ratio18;
}

export function parseBps(raw: number): Bps {
  if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_U32) {
    throw new RangeError(`Bps must be a u32 integer, got ${raw}`);
  }
  return raw as Bps;
}

export function parseLedgerSeq(raw: number): LedgerSeq {
  if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_U32) {
    throw new RangeError(`LedgerSeq must be a u32 integer, got ${raw}`);
  }
  return raw as LedgerSeq;
}

export function parseUnixSeconds(raw: number): UnixSeconds {
  if (!Number.isSafeInteger(raw) || raw < 0) {
    throw new RangeError(`UnixSeconds must be a non-negative safe integer, got ${raw}`);
  }
  return raw as UnixSeconds;
}

export function parseFeedId(raw: string): FeedId {
  if (!FEED_ID_RE.test(raw)) {
    throw new TypeError(`FeedId must be 64 lowercase hex chars starting with 0003, got "${raw}"`);
  }
  return raw as FeedId;
}

export function parseStrategyId(raw: string): StrategyId {
  if (!STRATEGY_ID_RE.test(raw)) {
    throw new TypeError(`Invalid StrategyId: "${raw}"`);
  }
  return raw as StrategyId;
}

export function parseTxHash(raw: string): TxHash {
  if (!HEX_64_RE.test(raw)) {
    throw new TypeError(`TxHash must be 64 lowercase hex chars, got "${raw}"`);
  }
  return raw as TxHash;
}

export interface Owner {
  readonly address: AccountId;
  readonly label?: string;
}

export const MODES = ["Normal", "ReduceOnly", "Paused", "Stopped"] as const;
export type Mode = (typeof MODES)[number];
export type Lifecycle = "Active" | "Killed" | "Unwound";
export type UnwindReason = "Killed" | "Expired" | "HeartbeatLapsed";
export type Actor = "owner" | "agent";

export function canSetMode(by: Actor, from: Mode, to: Mode, lifecycle: Lifecycle): boolean {
  if (lifecycle !== "Active") return false;
  if (by === "owner") return true;
  return MODES.indexOf(to) >= MODES.indexOf(from);
}

export type Side = "long" | "short";
export type Venue =
  | { readonly kind: "perp"; readonly market: ContractId; readonly feedId: FeedId; readonly symbol: string }
  | { readonly kind: "lending"; readonly pool: ContractId }
  | { readonly kind: "refinancer"; readonly receiver: ContractId };

export interface LoanSnapshot {
  readonly pool: ContractId;
  readonly collateral: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debt: TokenAmount;
  readonly cFactor: number;
  readonly lFactor: number;
  readonly observedAt: UnixSeconds;
  readonly synthetic?: true;
}

export interface IdleSupply {
  readonly pool: ContractId;
  readonly amount: TokenAmount;
}

export interface LossLimits {
  readonly maxDailyLoss: TokenAmount;
  readonly maxDrawdownBps: Bps;
}

export interface Limits {
  readonly venues: readonly Venue[];
  readonly maxOrderNotional: TokenAmount;
  readonly maxPositionNotional: TokenAmount;
  readonly maxLeverageBps: Bps;
  readonly expiresAtLedger: LedgerSeq;
  readonly heartbeatLedgers: number;
  readonly unwindBounty: TokenAmount;
  readonly loss: LossLimits;
}

export interface Mandate {
  readonly id: ContractId;
  readonly owner: AccountId;
  readonly agent: AccountId;
  readonly token: ContractId;
  readonly router: ContractId;
  readonly strategy: StrategyId;
  readonly limits: Limits;
  readonly mode: Mode;
  readonly lifecycle: Lifecycle;
  readonly lastHeartbeatLedger: LedgerSeq;
}

export type PriceSourceKind = "live" | "scenario" | "replay" | "mainnet";
export interface PriceTick {
  readonly markProxy?: "coinbase";
  readonly high?: Price18;
  readonly low?: Price18;
  readonly feedId: FeedId;
  readonly price: Price18;
  readonly bid: Price18;
  readonly ask: Price18;
  readonly observedAt: UnixSeconds;
  readonly source: PriceSourceKind;
  readonly scenario?: string;
}
export interface PriceSource {
  readonly kind: PriceSourceKind;
  latest(feedId: FeedId): PriceTick | undefined;
  subscribe(feedId: FeedId, onTick: (tick: PriceTick) => void): () => void;
}

export interface PositionView {
  readonly venue: Venue;
  readonly side: Side;
  readonly notional: TokenAmount;
  readonly margin: TokenAmount;
  readonly entryPrice: Price18;
  readonly unlocksAt: UnixSeconds;
}

export type Intent =
  | { readonly kind: "hold" }
  | {
      readonly kind: "open";
      readonly market: ContractId;
      readonly side: Side;
      readonly notional: TokenAmount;
      readonly margin: TokenAmount;
      readonly fundFrom?: ContractId;
    }
  | { readonly kind: "reduce"; readonly market: ContractId; readonly side: Side; readonly notional: TokenAmount | "all" }
  | { readonly kind: "set-mode"; readonly to: Mode }
  | { readonly kind: "supply-idle"; readonly pool: ContractId; readonly amount: TokenAmount }
  | { readonly kind: "recall-idle"; readonly pool: ContractId; readonly amount: TokenAmount | "all" }
  | { readonly kind: "refinance"; readonly toPool: ContractId; readonly receiver: ContractId };

export type Rate18 = Brand<bigint, "Rate18">;
export function parseRate18(raw: bigint | string | number): Rate18 {
  return BigInt(parseRatio18(raw)) as Rate18;
}

export interface SidePair<T> {
  readonly long: T;
  readonly short: T;
}

export interface SpotQuote {
  readonly venue: "sdex" | "aquarius";
  readonly bid: Price18;
  readonly ask: Price18;
  readonly observedAt: UnixSeconds;
}

export interface PerpMarketSnapshot {
  readonly synthetic?: true;
  readonly market: ContractId;
  readonly network: "testnet" | "mainnet";
  readonly observedAt: UnixSeconds;
  readonly accruedAt: UnixSeconds;
  readonly fundingRate: Rate18;
  readonly fundingMin: Rate18;
  readonly notional: SidePair<TokenAmount>;
  readonly tokens: SidePair<bigint>;
  readonly borrowRate: Rate18;
  readonly increasedBorrowRate: Rate18;
}

export interface MarketContextNeeds {
  readonly spot: boolean;
  readonly perp: boolean;
}

export interface MarketContext {
  readonly spot: SpotQuote | null;
  readonly perp: PerpMarketSnapshot | null;
}

export interface MarketContextSource {
  latest(tick: PriceTick, needs?: MarketContextNeeds): Promise<MarketContext>;
}

export interface Observation extends MarketContext {
  readonly tick: PriceTick;
  readonly positions: readonly PositionView[];
  readonly equity: TokenAmount;
  readonly mode: Mode;
  readonly loan?: LoanSnapshot | null;
}

export interface Strategy<S> {
  readonly id: StrategyId;
  readonly name: string;
  readonly needs?: MarketContextNeeds;
  init(): S;
  decide(state: S, obs: Observation, limits: Limits): { state: S; intent: Intent; rationale: string };
}

export type Verdict =
  | { readonly kind: "allowed" }
  | { readonly kind: "blocked"; readonly by: "mode" | "limit" | "loss" | "chain"; readonly reason: string };

/** `fillNotional` is what a trade really opened or closed, on the side its Intent names. Only trades have one. */
export type Outcome =
  | { readonly kind: "shadow"; readonly hypotheticalFill: Price18 }
  | { readonly kind: "simulated"; readonly fillPrice: Price18; readonly fillNotional?: TokenAmount }
  | {
      readonly kind: "submitted";
      readonly txHash: TxHash;
      readonly status: "SUCCESS" | "FAILED";
      readonly error?: string;
      readonly fillPrice?: Price18;
      readonly fillNotional?: TokenAmount;
    }
  | { readonly kind: "logged" }
  | { readonly kind: "skipped" };

export interface Decision {
  readonly id: string;
  readonly at: UnixSeconds;
  readonly mandate: ContractId;
  readonly strategy: StrategyId;
  readonly runMode: RunMode;
  readonly observation: Observation;
  readonly intent: Intent;
  readonly rationale: string;
  readonly verdict: Verdict;
  readonly outcome: Outcome;
}

export interface VenueAdapter {
  readonly venue: Venue;
  positions(holder: Address): Promise<readonly PositionView[]>;
  execute(mandate: Mandate, intent: Exclude<Intent, { kind: "hold" }>, tick: PriceTick): Promise<Outcome>;
}

export type RunMode = "replay" | "paper" | "live" | "shadow";
export interface RunModeSpec {
  readonly prices: PriceSourceKind;
  readonly execution: "simulated" | "testnet" | "none";
  readonly needsKeys: boolean;
  readonly network: "none" | "testnet" | "mainnet-read";
}
export const RUN_MODES: Record<RunMode, RunModeSpec> = {
  replay: { prices: "replay",  execution: "simulated", needsKeys: false, network: "none" },
  paper:  { prices: "live",    execution: "simulated", needsKeys: false, network: "testnet" },
  live:   { prices: "live",    execution: "testnet",   needsKeys: true,  network: "testnet" },
  shadow: { prices: "mainnet", execution: "none",      needsKeys: false, network: "mainnet-read" },
};
