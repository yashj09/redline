declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

export type AccountId = Brand<string, "AccountId">;
export type ContractId = Brand<string, "ContractId">;
export type TokenAmount = Brand<bigint, "TokenAmount">;
export type Price18 = Brand<bigint, "Price18">;
export type Bps = Brand<number, "Bps">;
export type UnixSeconds = Brand<number, "UnixSeconds">;
export type StrategyId = Brand<string, "StrategyId">;
export type TxHash = Brand<string, "TxHash">;

export const MODES = ["Normal", "ReduceOnly", "Paused", "Stopped"] as const;
export type Mode = (typeof MODES)[number];
export type Lifecycle = "Active" | "Killed" | "Unwound";
export type UnwindReason = "Killed" | "Expired" | "HeartbeatLapsed";
export type Side = "long" | "short";
export type PriceSourceKind = "live" | "scenario" | "replay" | "mainnet";
export type RunMode = "replay" | "paper" | "live" | "shadow";
export type OwnerSignerKind = "demo" | "wallet";
export type StrategyHealth = "ok" | "warning" | "critical" | "flat";

export interface HeartbeatView {
  readonly lastLedger: number;
  readonly currentLedger: number;
  readonly lapsesAtLedger: number;
  readonly sending: boolean;
}

export interface PositionRow {
  readonly side: Side;
  readonly notional: TokenAmount;
  readonly margin: TokenAmount;
  readonly entryPrice: Price18;
  readonly unrealizedPnl: TokenAmount;
  readonly unlocksAt: UnixSeconds;
}

export interface LimitsView {
  readonly maxOrderNotional: TokenAmount;
  readonly maxPositionNotional: TokenAmount;
  readonly maxLeverageBps: Bps;
  readonly maxDailyLoss: TokenAmount;
  readonly maxDrawdownBps: Bps;
  readonly heartbeatLedgers: number;
  readonly expiresAtLedger: number;
  readonly unwindBounty: TokenAmount;
}

/** How much of the limits is in use. */
export interface UsageView {
  readonly inMarket: TokenAmount;
  readonly leverageBps: Bps;
  readonly dailyLoss: TokenAmount;
  readonly drawdownBps: Bps;
}

export interface StrategyOption {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly needs: { readonly spot: boolean; readonly perp: boolean };
}

export function parseStrategyOption(raw: unknown): StrategyOption {
  const obj = asRecord(raw, "StrategyOption");
  const needs = asRecord(obj.needs, "StrategyOption.needs");
  if (typeof obj.name !== "string" || typeof obj.description !== "string" ||
      typeof needs.spot !== "boolean" || typeof needs.perp !== "boolean") {
    throw new TypeError("Invalid strategy metadata");
  }
  return {
    id: parseStrategyId(obj.id), name: obj.name, description: obj.description,
    needs: { spot: needs.spot, perp: needs.perp },
  };
}

export interface IdleSupplyRow {
  readonly pool: ContractId;
  readonly poolName: string;
  readonly amount: TokenAmount;
  readonly supplyAprPct: number | null;
}

export interface LoanRow {
  readonly pool: ContractId;
  readonly poolName: string;
  readonly collateral: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debt: TokenAmount;
  readonly cFactor: number;
  readonly lFactor: number;
  readonly healthFeed: number | null;
  readonly healthBlend: number | null;
  readonly borrowAprPct: number | null;
  readonly triggerHealth: number;
  readonly releaseHealth: number;
  readonly collateralDeltaUsdc: TokenAmount | null;
  readonly hedgeShortNotional: TokenAmount;
  readonly hedgeCoveragePct: number;
}

export interface LendingView {
  readonly enabled: boolean;
  readonly refinancerEnabled: boolean;
  readonly allowedPools: readonly { readonly id: ContractId; readonly name: string }[];
  readonly refinancer: ContractId | null;
  readonly liquidUsdc: TokenAmount;
  readonly idleSupplies: readonly IdleSupplyRow[];
  readonly totalIdleSupplied: TokenAmount;
  readonly loan: LoanRow | null;
}

export interface RefinancePlanView {
  readonly mandateId: ContractId;
  readonly fromPool: ContractId;
  readonly fromPoolName: string;
  readonly toPool: ContractId;
  readonly toPoolName: string;
  readonly receiver: ContractId;
  readonly supportedRoute: boolean;
  readonly collateralAsset: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debtAmount: TokenAmount;
  readonly sourceBorrowAprPct: number;
  readonly destBorrowAprPct: number;
  readonly aprDeltaBps: number;
  readonly destinationCostsMore: boolean;
  readonly healthFeed: { readonly before: number; readonly after: number };
  readonly healthBlend: { readonly before: number; readonly after: number };
  readonly canExecute: boolean;
  readonly reason?: string;
}

export interface AdoptableLoanPlanView {
  readonly kind: "adoptable";
  readonly fromPool: ContractId;
  readonly fromPoolName: string;
  readonly toPool: ContractId;
  readonly toPoolName: string;
  readonly receiver: ContractId | null;
  readonly collateralAsset: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debtAmount: TokenAmount;
  readonly debtLimit: TokenAmount;
  readonly destAvailableUsdc: TokenAmount;
  readonly hasLiquidity: boolean;
  readonly sourceBorrowAprPct: number;
  readonly destBorrowAprPct: number;
  readonly aprDeltaBps: number;
  readonly destinationCostsMore: boolean;
  readonly healthFeed: { readonly before: number; readonly after: number };
  readonly healthBlend: { readonly before: number; readonly after: number };
  readonly canExecute: boolean;
  readonly reason?: string;
}

export interface UnsupportedWalletLoanView {
  readonly kind: "unsupported";
  readonly pool: ContractId;
  readonly poolName: string;
  readonly reason: string;
}

export type AdoptPlanEntryView = AdoptableLoanPlanView | UnsupportedWalletLoanView;

export interface AdoptPlanResponseView {
  readonly mandateId: ContractId;
  readonly owner: AccountId;
  readonly adopter: ContractId | null;
  readonly loans: readonly AdoptPlanEntryView[];
}

export interface ConsoleAiMeta {
  readonly enabled: boolean;
  readonly provider?: string;
  readonly model?: string;
  readonly reason?: string;
}

export interface DraftResponseView {
  readonly strategyKind: string;
  readonly limits: {
    readonly maxOrderNotional: TokenAmount;
    readonly maxPositionNotional: TokenAmount;
    readonly maxLeverageBps: number;
    readonly expiresInLedgers: number;
    readonly heartbeatLedgers: number;
    readonly unwindBounty: TokenAmount;
    readonly maxDailyLoss: TokenAmount;
    readonly maxDrawdownBps: number;
    readonly includeLending?: boolean;
    readonly includeRefinancer?: boolean;
  };
  readonly deposit: TokenAmount;
  readonly defaulted: readonly string[];
  readonly notes: readonly string[];
  readonly provider: string;
  readonly model: string;
}

export interface ExplanationView {
  readonly text: string;
  readonly source: "template" | "ai";
}

export interface ExplanationEventView {
  readonly mandateId: ContractId;
  readonly decisionId: string;
  readonly explanation: ExplanationView;
}

export type AgentStatus = "running" | "stopped" | "errored";

export interface StrategyRow {
  readonly strategyKind: string;
  readonly mandateId: ContractId;
  readonly strategy: StrategyId;
  readonly runMode: RunMode;
  readonly mode: Mode;
  readonly lifecycle: Lifecycle;
  readonly unwindable: UnwindReason | null;
  readonly equity: TokenAmount;
  readonly pnl: TokenAmount;
  /** Cash the Owner can take out now. The rest of `equity` is in the market, lent out or kept for closing fees. */
  readonly withdrawable: TokenAmount;
  readonly position: PositionRow | null;
  readonly health: StrategyHealth;
  readonly limits: LimitsView;
  readonly usage: UsageView;
  readonly heartbeat: HeartbeatView;
  readonly agentRunning: boolean;
  readonly agentStatus: AgentStatus;
  readonly agentError: string | null;
  readonly lending: LendingView;
}

export interface FeedView {
  readonly source: PriceSourceKind;
  readonly scenario?: string;
  readonly price: Price18;
  readonly observedAt: UnixSeconds;
}

export interface TxRecord {
  readonly at: UnixSeconds;
  readonly mandateId?: ContractId;
  readonly label: string;
  readonly hash: TxHash;
  readonly status: "SUCCESS" | "FAILED";
  readonly error?: string;
  readonly explorerUrl: string | null;
}

export interface ConsoleState {
  readonly network: "testnet";
  readonly runMode: RunMode;
  /** The Agent's own time. It runs `clockSpeed` times as fast as real time. */
  readonly now: UnixSeconds;
  readonly clockSpeed: number;
  readonly owner: { readonly address: AccountId; readonly kind: OwnerSignerKind } | null;
  readonly strategies: readonly StrategyRow[];
  readonly feed: FeedView | null;
  readonly txs: readonly TxRecord[];
}

export interface ConsoleMeta {
  readonly network: "testnet";
  readonly runMode: RunMode;
  readonly market: ContractId;
  readonly symbol: string;
  readonly feedId: string;
  readonly token: ContractId;
  readonly router: ContractId;
  readonly agentAddress: AccountId;
  readonly ownerUsdcBalance: TokenAmount | null;
  readonly currentLedger: number;
  readonly lendingPools: readonly { readonly id: ContractId; readonly name: string }[];
  readonly refinancer: ContractId | null;
  readonly adopter: ContractId | null;
  readonly collateralAsset: ContractId | null;
  readonly ai: ConsoleAiMeta;
}

/** What a trade really did. An `open` puts `notional` on `side`, and a `reduce` takes it off. */
export interface FillView {
  readonly side: Side;
  readonly notional: TokenAmount;
  readonly price: Price18;
}

export interface DecisionView {
  readonly id: string;
  readonly at: UnixSeconds;
  readonly mandate?: ContractId;
  readonly runMode: RunMode;
  readonly mode: Mode;
  readonly equity: TokenAmount;
  readonly price: Price18;
  readonly source: PriceSourceKind;
  readonly scenario?: string;
  readonly intentKind: string;
  readonly intentSummary: string;
  readonly rationale: string;
  readonly explanation?: ExplanationView;
  readonly verdictKind: "allowed" | "blocked";
  readonly verdictDetail: string;
  readonly outcomeKind: string;
  /** Set once a trade has filled, in practice or on testnet. */
  readonly fill?: FillView;
  readonly hypotheticalFill?: Price18;
  readonly markProxy?: "coinbase";
  readonly txHash?: TxHash;
  readonly txStatus?: "SUCCESS" | "FAILED";
  readonly outcomeError?: string;
}

export interface UnwindResult {
  readonly tx: TxRecord;
  readonly reason: UnwindReason;
  readonly stranger: AccountId;
  readonly ownerBalanceBefore: TokenAmount;
  readonly ownerBalanceAfter: TokenAmount;
  readonly returnedToOwner: TokenAmount;
  readonly bountyPaid: TokenAmount;
}

const MIN_I128 = -(1n << 127n);
const MAX_I128 = (1n << 127n) - 1n;
const MAX_U32 = 0xffff_ffff;
const INT_STR_RE = /^-?\d+$/;
const ACCOUNT_RE = /^G[A-Z2-7]{55}$/;
const CONTRACT_RE = /^C[A-Z2-7]{55}$/;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const STRATEGY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError(`Expected object for ${label}`);
  }
  return raw as Record<string, unknown>;
}

function parseBigIntField(raw: unknown, label: string): bigint {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw)) {
      throw new RangeError(`${label} must be a safe integer, got ${raw}`);
    }
    return BigInt(raw);
  }
  if (typeof raw === "string" && INT_STR_RE.test(raw)) {
    return BigInt(raw);
  }
  throw new TypeError(`${label} must be a decimal integer string, got ${JSON.stringify(raw)}`);
}

export function parseAccountId(raw: unknown): AccountId {
  if (typeof raw !== "string" || !ACCOUNT_RE.test(raw)) {
    throw new TypeError(`Invalid Stellar AccountId: ${JSON.stringify(raw)}`);
  }
  return raw as AccountId;
}

export function parseContractId(raw: unknown): ContractId {
  if (typeof raw !== "string" || !CONTRACT_RE.test(raw)) {
    throw new TypeError(`Invalid Stellar ContractId: ${JSON.stringify(raw)}`);
  }
  return raw as ContractId;
}

export function parseTokenAmount(raw: unknown): TokenAmount {
  const value = parseBigIntField(raw, "TokenAmount");
  if (value < MIN_I128 || value > MAX_I128) {
    throw new RangeError(`TokenAmount out of i128 range: ${value}`);
  }
  return value as TokenAmount;
}

export function parsePrice18(raw: unknown): Price18 {
  const value = parseBigIntField(raw, "Price18");
  if (value <= 0n || value > MAX_I128) {
    throw new RangeError(`Price18 must be positive i128: ${value}`);
  }
  return value as Price18;
}

export function parseBps(raw: unknown): Bps {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0 || raw > MAX_U32) {
    throw new RangeError(`Invalid Bps: ${JSON.stringify(raw)}`);
  }
  return raw as Bps;
}

export function parseUnixSeconds(raw: unknown): UnixSeconds {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    throw new RangeError(`Invalid UnixSeconds: ${JSON.stringify(raw)}`);
  }
  return raw as UnixSeconds;
}

function parseCount(raw: unknown, label: string): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    throw new RangeError(`Invalid ${label}: ${JSON.stringify(raw)}`);
  }
  return raw;
}

function parseClockSpeed(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1) {
    throw new RangeError(`Invalid clockSpeed: ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function parseStrategyId(raw: unknown): StrategyId {
  if (typeof raw !== "string" || !STRATEGY_RE.test(raw)) {
    throw new TypeError(`Invalid StrategyId: ${JSON.stringify(raw)}`);
  }
  return raw as StrategyId;
}

export function parseTxHash(raw: unknown): TxHash {
  if (typeof raw !== "string" || !HEX_64_RE.test(raw)) {
    throw new TypeError(`Invalid TxHash: ${JSON.stringify(raw)}`);
  }
  return raw as TxHash;
}

function parseMode(raw: unknown): Mode {
  if (typeof raw !== "string" || !(MODES as readonly string[]).includes(raw)) {
    throw new TypeError(`Invalid Mode: ${JSON.stringify(raw)}`);
  }
  return raw as Mode;
}

function parseSide(raw: unknown): Side {
  if (raw === "long" || raw === "short") return raw;
  throw new TypeError(`Invalid Side: ${JSON.stringify(raw)}`);
}

function parseLifecycle(raw: unknown): Lifecycle {
  if (raw === "Active" || raw === "Killed" || raw === "Unwound") return raw;
  throw new TypeError(`Invalid Lifecycle: ${JSON.stringify(raw)}`);
}

function parseUnwindReason(raw: unknown): UnwindReason | null {
  if (raw === null || raw === undefined) return null;
  if (raw === "Killed" || raw === "Expired" || raw === "HeartbeatLapsed") return raw;
  throw new TypeError(`Invalid UnwindReason: ${JSON.stringify(raw)}`);
}

function parsePriceSourceKind(raw: unknown): PriceSourceKind {
  if (raw === "live" || raw === "scenario" || raw === "replay" || raw === "mainnet") return raw;
  throw new TypeError(`Invalid PriceSourceKind: ${JSON.stringify(raw)}`);
}

function parseRunMode(raw: unknown): RunMode {
  if (raw === "replay" || raw === "paper" || raw === "live" || raw === "shadow") return raw;
  throw new TypeError(`Invalid RunMode: ${JSON.stringify(raw)}`);
}

function parseHealth(raw: unknown): StrategyHealth {
  if (raw === "ok" || raw === "warning" || raw === "critical" || raw === "flat") return raw;
  throw new TypeError(`Invalid StrategyHealth: ${JSON.stringify(raw)}`);
}

export function parseFeedView(raw: unknown): FeedView {
  const obj = asRecord(raw, "FeedView");
  return {
    source: parsePriceSourceKind(obj.source),
    ...(typeof obj.scenario === "string" ? { scenario: obj.scenario } : {}),
    price: parsePrice18(obj.price),
    observedAt: parseUnixSeconds(obj.observedAt),
  };
}

export function parseTxRecord(raw: unknown): TxRecord {
  const obj = asRecord(raw, "TxRecord");
  const status = obj.status === "SUCCESS" || obj.status === "FAILED" ? obj.status : null;
  if (!status) throw new TypeError(`Invalid TxRecord status: ${JSON.stringify(obj.status)}`);
  if (typeof obj.label !== "string" || (typeof obj.explorerUrl !== "string" && obj.explorerUrl !== null)) {
    throw new TypeError("TxRecord missing label or explorerUrl");
  }
  return {
    at: parseUnixSeconds(obj.at),
    ...(obj.mandateId !== undefined ? { mandateId: parseContractId(obj.mandateId) } : {}),
    label: obj.label,
    hash: parseTxHash(obj.hash),
    status,
    ...(typeof obj.error === "string" ? { error: obj.error } : {}),
    explorerUrl: obj.explorerUrl,
  };
}

function parsePositionRow(raw: unknown): PositionRow {
  const obj = asRecord(raw, "PositionRow");
  return {
    side: parseSide(obj.side),
    notional: parseTokenAmount(obj.notional),
    margin: parseTokenAmount(obj.margin),
    entryPrice: parsePrice18(obj.entryPrice),
    unrealizedPnl: parseTokenAmount(obj.unrealizedPnl),
    unlocksAt: parseUnixSeconds(obj.unlocksAt),
  };
}

function parseLimitsView(raw: unknown): LimitsView {
  const obj = asRecord(raw, "LimitsView");
  return {
    maxOrderNotional: parseTokenAmount(obj.maxOrderNotional),
    maxPositionNotional: parseTokenAmount(obj.maxPositionNotional),
    maxLeverageBps: parseBps(obj.maxLeverageBps),
    maxDailyLoss: parseTokenAmount(obj.maxDailyLoss),
    maxDrawdownBps: parseBps(obj.maxDrawdownBps),
    heartbeatLedgers: parseCount(obj.heartbeatLedgers, "heartbeatLedgers"),
    expiresAtLedger: parseCount(obj.expiresAtLedger, "expiresAtLedger"),
    unwindBounty: parseTokenAmount(obj.unwindBounty),
  };
}

function parseUsageView(raw: unknown): UsageView {
  const obj = asRecord(raw, "UsageView");
  return {
    inMarket: parseTokenAmount(obj.inMarket),
    leverageBps: parseBps(obj.leverageBps),
    dailyLoss: parseTokenAmount(obj.dailyLoss),
    drawdownBps: parseBps(obj.drawdownBps),
  };
}

function parseLendingView(raw: unknown): LendingView {
  if (!raw || typeof raw !== "object") {
    return {
      enabled: false,
      refinancerEnabled: false,
      allowedPools: [],
      refinancer: null,
      liquidUsdc: parseTokenAmount("0"),
      idleSupplies: [],
      totalIdleSupplied: parseTokenAmount("0"),
      loan: null,
    };
  }
  const obj = asRecord(raw, "LendingView");
  const allowedPools = Array.isArray(obj.allowedPools)
    ? obj.allowedPools.map((p) => {
        const rec = asRecord(p, "LendingPool");
        return { id: parseContractId(rec.id), name: String(rec.name ?? "") };
      })
    : [];
  const idleSupplies: IdleSupplyRow[] = Array.isArray(obj.idleSupplies)
    ? obj.idleSupplies.map((s) => {
        const rec = asRecord(s, "IdleSupplyRow");
        return {
          pool: parseContractId(rec.pool),
          poolName: String(rec.poolName ?? ""),
          amount: parseTokenAmount(rec.amount),
          supplyAprPct: typeof rec.supplyAprPct === "number" ? rec.supplyAprPct : null,
        };
      })
    : [];
  let loan: LoanRow | null = null;
  if (obj.loan && typeof obj.loan === "object") {
    const l = asRecord(obj.loan, "LoanRow");
    loan = {
      pool: parseContractId(l.pool),
      poolName: String(l.poolName ?? ""),
      collateral: parseContractId(l.collateral),
      collateralAmount: parseTokenAmount(l.collateralAmount),
      debt: parseTokenAmount(l.debt),
      cFactor: Number(l.cFactor ?? 0),
      lFactor: Number(l.lFactor ?? 0),
      healthFeed: typeof l.healthFeed === "number" ? l.healthFeed : null,
      healthBlend: typeof l.healthBlend === "number" ? l.healthBlend : null,
      borrowAprPct: typeof l.borrowAprPct === "number" ? l.borrowAprPct : null,
      triggerHealth: Number(l.triggerHealth ?? 1.35),
      releaseHealth: Number(l.releaseHealth ?? 1.5),
      collateralDeltaUsdc:
        l.collateralDeltaUsdc !== null && l.collateralDeltaUsdc !== undefined
          ? parseTokenAmount(l.collateralDeltaUsdc)
          : null,
      hedgeShortNotional: parseTokenAmount(l.hedgeShortNotional ?? "0"),
      hedgeCoveragePct: Number(l.hedgeCoveragePct ?? 0),
    };
  }
  return {
    enabled: Boolean(obj.enabled),
    refinancerEnabled: Boolean(obj.refinancerEnabled),
    allowedPools,
    refinancer: typeof obj.refinancer === "string" ? parseContractId(obj.refinancer) : null,
    liquidUsdc: parseTokenAmount(obj.liquidUsdc ?? "0"),
    idleSupplies,
    totalIdleSupplied: parseTokenAmount(obj.totalIdleSupplied ?? "0"),
    loan,
  };
}

export function parseRefinancePlan(raw: unknown): RefinancePlanView {
  const obj = asRecord(raw, "RefinancePlanView");
  const hf = asRecord(obj.healthFeed, "RefinancePlanView.healthFeed");
  const hb = asRecord(obj.healthBlend, "RefinancePlanView.healthBlend");
  return {
    mandateId: parseContractId(obj.mandateId),
    fromPool: parseContractId(obj.fromPool),
    fromPoolName: String(obj.fromPoolName ?? ""),
    toPool: parseContractId(obj.toPool),
    toPoolName: String(obj.toPoolName ?? ""),
    receiver: parseContractId(obj.receiver),
    supportedRoute: Boolean(obj.supportedRoute),
    collateralAsset: parseContractId(obj.collateralAsset),
    collateralAmount: parseTokenAmount(obj.collateralAmount),
    debtAmount: parseTokenAmount(obj.debtAmount),
    sourceBorrowAprPct: Number(obj.sourceBorrowAprPct ?? 0),
    destBorrowAprPct: Number(obj.destBorrowAprPct ?? 0),
    aprDeltaBps: Number(obj.aprDeltaBps ?? 0),
    destinationCostsMore: Boolean(obj.destinationCostsMore),
    healthFeed: { before: Number(hf.before ?? 0), after: Number(hf.after ?? 0) },
    healthBlend: { before: Number(hb.before ?? 0), after: Number(hb.after ?? 0) },
    canExecute: Boolean(obj.canExecute),
    ...(typeof obj.reason === "string" ? { reason: obj.reason } : {}),
  };
}

export function parseAdoptPlanResponse(raw: unknown): AdoptPlanResponseView {
  const obj = asRecord(raw, "AdoptPlanResponseView");
  const loans: AdoptPlanEntryView[] = Array.isArray(obj.loans)
    ? obj.loans.map((item) => {
        const rec = asRecord(item, "AdoptPlanEntryView");
        if (rec.kind === "unsupported") {
          return {
            kind: "unsupported",
            pool: parseContractId(rec.pool),
            poolName: String(rec.poolName ?? ""),
            reason: String(rec.reason ?? "Unsupported loan"),
          };
        }
        const hf = asRecord(rec.healthFeed, "AdoptableLoanPlanView.healthFeed");
        const hb = asRecord(rec.healthBlend, "AdoptableLoanPlanView.healthBlend");
        return {
          kind: "adoptable",
          fromPool: parseContractId(rec.fromPool),
          fromPoolName: String(rec.fromPoolName ?? ""),
          toPool: parseContractId(rec.toPool),
          toPoolName: String(rec.toPoolName ?? ""),
          receiver: typeof rec.receiver === "string" ? parseContractId(rec.receiver) : null,
          collateralAsset: parseContractId(rec.collateralAsset),
          collateralAmount: parseTokenAmount(rec.collateralAmount),
          debtAmount: parseTokenAmount(rec.debtAmount),
          debtLimit: parseTokenAmount(rec.debtLimit),
          destAvailableUsdc: parseTokenAmount(rec.destAvailableUsdc ?? "0"),
          hasLiquidity: Boolean(rec.hasLiquidity),
          sourceBorrowAprPct: Number(rec.sourceBorrowAprPct ?? 0),
          destBorrowAprPct: Number(rec.destBorrowAprPct ?? 0),
          aprDeltaBps: Number(rec.aprDeltaBps ?? 0),
          destinationCostsMore: Boolean(rec.destinationCostsMore),
          healthFeed: { before: Number(hf.before ?? 0), after: Number(hf.after ?? 0) },
          healthBlend: { before: Number(hb.before ?? 0), after: Number(hb.after ?? 0) },
          canExecute: Boolean(rec.canExecute),
          ...(typeof rec.reason === "string" ? { reason: rec.reason } : {}),
        };
      })
    : [];

  return {
    mandateId: parseContractId(obj.mandateId),
    owner: parseAccountId(obj.owner),
    adopter: typeof obj.adopter === "string" ? parseContractId(obj.adopter) : null,
    loans,
  };
}

export function parseDraftResponse(raw: unknown): DraftResponseView {
  const obj = asRecord(raw, "DraftResponseView");
  const lim = asRecord(obj.limits, "DraftResponseView.limits");
  return {
    strategyKind: String(obj.strategyKind ?? "trend"),
    limits: {
      maxOrderNotional: parseTokenAmount(lim.maxOrderNotional),
      maxPositionNotional: parseTokenAmount(lim.maxPositionNotional),
      maxLeverageBps: Number(lim.maxLeverageBps ?? 50_000),
      expiresInLedgers: Number(lim.expiresInLedgers ?? 17_280),
      heartbeatLedgers: Number(lim.heartbeatLedgers ?? 12),
      unwindBounty: parseTokenAmount(lim.unwindBounty ?? "0"),
      maxDailyLoss: parseTokenAmount(lim.maxDailyLoss),
      maxDrawdownBps: Number(lim.maxDrawdownBps ?? 250),
      ...(typeof lim.includeLending === "boolean" ? { includeLending: lim.includeLending } : {}),
      ...(typeof lim.includeRefinancer === "boolean"
        ? { includeRefinancer: lim.includeRefinancer }
        : {}),
    },
    deposit: parseTokenAmount(obj.deposit ?? "0"),
    defaulted: Array.isArray(obj.defaulted) ? obj.defaulted.map(String) : [],
    notes: Array.isArray(obj.notes) ? obj.notes.map(String) : [],
    provider: String(obj.provider ?? ""),
    model: String(obj.model ?? ""),
  };
}

function parseExplanationView(raw: unknown): ExplanationView | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.text !== "string") return undefined;
  const source = obj.source === "ai" ? "ai" : "template";
  return { text: obj.text, source };
}

export function parseExplanationEvent(raw: unknown): ExplanationEventView {
  const obj = asRecord(raw, "ExplanationEventView");
  const exp = parseExplanationView(obj.explanation);
  if (!exp) throw new TypeError("ExplanationEventView missing explanation");
  return {
    mandateId: parseContractId(obj.mandateId),
    decisionId: String(obj.decisionId ?? ""),
    explanation: exp,
  };
}

function parseAgentStatus(raw: unknown, agentRunning: boolean, agentError: string | null): AgentStatus {
  if (raw === "running" || raw === "stopped" || raw === "errored") return raw;
  if (agentRunning) return "running";
  return agentError ? "errored" : "stopped";
}

function parseStrategyRow(raw: unknown): StrategyRow {
  const obj = asRecord(raw, "StrategyRow");
  const hb = asRecord(obj.heartbeat, "HeartbeatView");
  const agentRunning = Boolean(obj.agentRunning);
  const agentError = typeof obj.agentError === "string" && obj.agentError.length > 0 ? obj.agentError : null;
  return {
    mandateId: parseContractId(obj.mandateId),
    strategy: parseStrategyId(obj.strategy),
    strategyKind: parseStrategyId(obj.strategyKind ?? "trend"),
    runMode: parseRunMode(obj.runMode),
    mode: parseMode(obj.mode),
    lifecycle: parseLifecycle(obj.lifecycle),
    unwindable: parseUnwindReason(obj.unwindable),
    equity: parseTokenAmount(obj.equity),
    pnl: parseTokenAmount(obj.pnl),
    withdrawable: parseTokenAmount(obj.withdrawable),
    position: obj.position ? parsePositionRow(obj.position) : null,
    health: parseHealth(obj.health),
    limits: parseLimitsView(obj.limits),
    usage: parseUsageView(obj.usage),
    heartbeat: {
      lastLedger: Number(hb.lastLedger),
      currentLedger: Number(hb.currentLedger),
      lapsesAtLedger: Number(hb.lapsesAtLedger),
      sending: Boolean(hb.sending),
    },
    agentRunning,
    agentStatus: parseAgentStatus(obj.agentStatus, agentRunning, agentError),
    agentError,
    lending: parseLendingView(obj.lending),
  };
}

export function parseConsoleState(raw: unknown): ConsoleState {
  const obj = asRecord(raw, "ConsoleState");
  if (obj.network !== "testnet") {
    throw new TypeError(`Expected testnet network, got ${JSON.stringify(obj.network)}`);
  }
  let owner: ConsoleState["owner"] = null;
  if (obj.owner !== null && obj.owner !== undefined) {
    const o = asRecord(obj.owner, "ConsoleState.owner");
    if (o.kind !== "demo" && o.kind !== "wallet") {
      throw new TypeError(`Invalid OwnerSignerKind: ${JSON.stringify(o.kind)}`);
    }
    owner = { address: parseAccountId(o.address), kind: o.kind };
  }
  const strategies = Array.isArray(obj.strategies)
    ? obj.strategies.map(parseStrategyRow)
    : [];
  const txs = Array.isArray(obj.txs) ? obj.txs.map(parseTxRecord) : [];
  return {
    network: "testnet",
    runMode: parseRunMode(obj.runMode),
    now: parseUnixSeconds(obj.now),
    clockSpeed: parseClockSpeed(obj.clockSpeed),
    owner,
    strategies,
    feed: obj.feed ? parseFeedView(obj.feed) : null,
    txs,
  };
}

export function parseConsoleMeta(raw: unknown): ConsoleMeta {
  const obj = asRecord(raw, "ConsoleMeta");
  return {
    network: "testnet",
    runMode: parseRunMode(obj.runMode),
    market: parseContractId(obj.market),
    symbol: String(obj.symbol ?? "XLM-USD"),
    feedId: String(obj.feedId ?? ""),
    token: parseContractId(obj.token),
    router: parseContractId(obj.router),
    agentAddress: parseAccountId(obj.agentAddress),
    ownerUsdcBalance:
      obj.ownerUsdcBalance !== null && obj.ownerUsdcBalance !== undefined
        ? parseTokenAmount(obj.ownerUsdcBalance)
        : null,
    currentLedger: Number(obj.currentLedger ?? 0),
    lendingPools: Array.isArray(obj.lendingPools)
      ? obj.lendingPools.map((p) => {
          const rec = asRecord(p, "ConsoleMeta.lendingPool");
          return { id: parseContractId(rec.id), name: String(rec.name ?? "") };
        })
      : [],
    refinancer: typeof obj.refinancer === "string" ? parseContractId(obj.refinancer) : null,
    adopter: typeof obj.adopter === "string" ? parseContractId(obj.adopter) : null,
    collateralAsset:
      typeof obj.collateralAsset === "string" ? parseContractId(obj.collateralAsset) : null,
    ai:
      obj.ai && typeof obj.ai === "object"
        ? {
            enabled: Boolean((obj.ai as Record<string, unknown>).enabled),
            ...(typeof (obj.ai as Record<string, unknown>).provider === "string"
              ? { provider: String((obj.ai as Record<string, unknown>).provider) }
              : {}),
            ...(typeof (obj.ai as Record<string, unknown>).model === "string"
              ? { model: String((obj.ai as Record<string, unknown>).model) }
              : {}),
            ...(typeof (obj.ai as Record<string, unknown>).reason === "string"
              ? { reason: String((obj.ai as Record<string, unknown>).reason) }
              : {}),
          }
        : { enabled: false },
  };
}

export function parseDecisionView(raw: unknown): DecisionView {
  const obj = asRecord(raw, "Decision");
  const obs = asRecord(obj.observation, "Decision.observation");
  const tick = asRecord(obs.tick, "Decision.observation.tick");
  const intent = asRecord(obj.intent, "Decision.intent");
  const verdict = asRecord(obj.verdict, "Decision.verdict");
  const outcome = asRecord(obj.outcome, "Decision.outcome");

  const intentKind = String(intent.kind ?? "hold");
  let intentSummary = intentKind;
  if (intentKind === "open") {
    const n = intent.notional !== undefined ? formatUsdc(parseTokenAmount(intent.notional), 2) : "";
    const tag = typeof intent.fundFrom === "string" ? "open_funded" : "open";
    intentSummary = `${tag} ${String(intent.side ?? "")} ${n}`.trim();
  } else if (intentKind === "reduce") {
    intentSummary = `reduce ${String(intent.side ?? "")} ${String(intent.notional ?? "")}`.trim();
  } else if (intentKind === "set-mode") {
    intentSummary = `set_mode(${String(intent.to ?? "")})`;
  } else if (intentKind === "supply-idle") {
    const a = intent.amount !== undefined ? formatUsdc(parseTokenAmount(intent.amount), 2) : "";
    intentSummary = `supply_idle ${a}`.trim();
  } else if (intentKind === "recall-idle") {
    const a =
      intent.amount === "all"
        ? "all"
        : intent.amount !== undefined
          ? formatUsdc(parseTokenAmount(intent.amount), 2)
          : "";
    intentSummary = `recall_idle ${a}`.trim();
  } else if (intentKind === "refinance") {
    intentSummary = "refinance";
  }

  const verdictKind = verdict.kind === "blocked" ? "blocked" : "allowed";
  const verdictDetail =
    verdictKind === "blocked"
      ? `${String(verdict.by ?? "rule")}: ${String(verdict.reason ?? "")}`
      : "allowed";

  const outcomeKind = String(outcome.kind ?? "skipped");
  const txHash = typeof outcome.txHash === "string" ? parseTxHash(outcome.txHash) : undefined;
  const txStatus =
    outcome.status === "SUCCESS" || outcome.status === "FAILED" ? outcome.status : undefined;
  const outcomeError = typeof outcome.error === "string" ? outcome.error : undefined;

  return {
    id: String(obj.id ?? ""),
    at: parseUnixSeconds(obj.at),
    ...(typeof obj.mandate === "string" ? { mandate: parseContractId(obj.mandate) } : {}),
    runMode: parseRunMode(obj.runMode),
    mode: parseMode(obs.mode),
    equity: parseTokenAmount(obs.equity),
    price: parsePrice18(tick.price),
    source: parsePriceSourceKind(tick.source),
    ...(typeof tick.scenario === "string" ? { scenario: tick.scenario } : {}),
    intentKind,
    intentSummary,
    rationale: String(obj.rationale ?? ""),
    ...(parseExplanationView(obj.explanation)
      ? { explanation: parseExplanationView(obj.explanation) }
      : {}),
    verdictKind,
    verdictDetail,
    outcomeKind,
    ...(outcome.fillNotional !== undefined
      ? {
          fill: {
            side: parseSide(intent.side),
            notional: parseTokenAmount(outcome.fillNotional),
            price: parsePrice18(outcome.fillPrice),
          },
        }
      : {}),
    ...(outcomeKind === "shadow" ? { hypotheticalFill: parsePrice18(outcome.hypotheticalFill) } : {}),
    ...(tick.markProxy === "coinbase" ? { markProxy: tick.markProxy } : {}),
    ...(txHash ? { txHash } : {}),
    ...(txStatus ? { txStatus } : {}),
    ...(outcomeError ? { outcomeError } : {}),
  };
}

export function parseUnwindResult(raw: unknown): UnwindResult {
  const obj = asRecord(raw, "UnwindResult");
  const reason = parseUnwindReason(obj.reason);
  if (!reason) throw new TypeError("UnwindResult missing reason");
  return {
    tx: parseTxRecord(obj.tx),
    reason,
    stranger: parseAccountId(obj.stranger),
    ownerBalanceBefore: parseTokenAmount(obj.ownerBalanceBefore),
    ownerBalanceAfter: parseTokenAmount(obj.ownerBalanceAfter),
    returnedToOwner: parseTokenAmount(obj.returnedToOwner),
    bountyPaid: parseTokenAmount(obj.bountyPaid),
  };
}

export function parseUsdcInputToTokenAmount(raw: string): TokenAmount {
  const trimmed = raw.trim();
  if (!DECIMAL_RE.test(trimmed)) {
    throw new TypeError(`Invalid USDC amount: "${raw}"`);
  }
  const [whole, frac = ""] = trimmed.split(".");
  if (frac.length > 7) {
    throw new RangeError(`USDC supports at most 7 decimals, got "${raw}"`);
  }
  const stroops = BigInt(whole!) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
  return parseTokenAmount(stroops);
}

export function formatUsdc(amount: TokenAmount, decimals = 2): string {
  const sign = amount < 0n ? "-" : "";
  const abs = amount < 0n ? -amount : amount;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return decimals > 0 ? `${sign}${whole}.${frac} USDC` : `${sign}${whole} USDC`;
}

export function formatSignedUsdc(amount: TokenAmount, decimals = 2): string {
  const prefix = amount > 0n ? "+" : "";
  return `${prefix}${formatUsdc(amount, decimals)}`;
}

export function formatPrice18(price: Price18, decimals = 4): string {
  const whole = price / 1_000_000_000_000_000_000n;
  const frac = (price % 1_000_000_000_000_000_000n)
    .toString()
    .padStart(18, "0")
    .slice(0, decimals);
  return `$${whole}.${frac}`;
}

export function price18ToNumber(price: Price18): number {
  return Number(price) / 1e18;
}

export function tokenAmountToNumber(amount: TokenAmount): number {
  return Number(amount) / 1e7;
}

export function shortAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-6)}`;
}

export function formatXlm(amount: TokenAmount, decimals = 2): string {
  const sign = amount < 0n ? "-" : "";
  const abs = amount < 0n ? -amount : amount;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return decimals > 0 ? `${sign}${whole}.${frac} XLM` : `${sign}${whole} XLM`;
}

export function contractExplorerUrl(contractId: ContractId): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function txExplorerUrl(hash: TxHash): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}
