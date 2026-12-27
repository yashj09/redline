import type { ConsoleAiMeta } from "./ai/types.js";
import type { Explanation } from "./ai/explanations.js";

export type DecisionExplanation = Explanation;

export interface ExplanationEventData {
  readonly mandateId: ContractId;
  readonly decisionId: string;
  readonly explanation: DecisionExplanation;
}
import type {
  AccountId,
  Bps,
  ContractId,
  Lifecycle,
  LossLimits,
  LossUsage,
  Mode,
  Price18,
  PriceSourceKind,
  RunMode,
  Side,
  StrategyId,
  StrategyKind,
  TokenAmount,
  TxHash,
  UnixSeconds,
  UnwindReason,
} from "@redline/core";

export type OwnerSignerKind = "demo" | "wallet";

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

export interface LimitsView extends LossLimits {
  readonly maxOrderNotional: TokenAmount;
  readonly maxPositionNotional: TokenAmount;
  readonly maxLeverageBps: Bps;
  readonly heartbeatLedgers: number;
  readonly expiresAtLedger: number;
  readonly unwindBounty: TokenAmount;
}

/** How much of the limits is in use. */
export interface UsageView extends LossUsage {
  /** Open notional across all positions. */
  readonly inMarket: TokenAmount;
  readonly leverageBps: number;
}

export type StrategyHealth = "ok" | "warning" | "critical" | "flat";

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

export type AgentStatus = "running" | "stopped" | "errored";

export interface StrategyRow {
  readonly mandateId: ContractId;
  readonly strategy: StrategyId;
  readonly strategyKind: StrategyKind;
  readonly runMode: RunMode;
  readonly mode: Mode;
  readonly lifecycle: Lifecycle;
  readonly unwindable: UnwindReason | null;
  readonly equity: TokenAmount;
  /** Since the Owner last let it trade. */
  readonly pnl: TokenAmount;
  /** The same with every earlier stretch added, so letting it trade again does not hide a loss. */
  readonly totalPnl: TokenAmount;
  /** False for a Mandate from before earlier stretches were kept. Its total then starts at the stretch that was running. */
  readonly totalIsWhole: boolean;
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
  /** Null for simulated transactions, which no explorer can show. */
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

export interface LimitsForm {
  readonly maxOrderNotional: TokenAmount;
  readonly maxPositionNotional: TokenAmount;
  readonly maxLeverageBps: Bps;
  readonly expiresAtLedger?: number;
  readonly expiresInLedgers?: number;
  readonly heartbeatLedgers: number;
  readonly unwindBounty: TokenAmount;
  readonly maxDailyLoss: TokenAmount;
  readonly maxDrawdownBps: Bps;
  readonly includeLending?: boolean;
  readonly includeRefinancer?: boolean;
}

/** Which limits the Owner can change on a running Mandate. The rest stay as they were deployed. */
export type LimitChanges = Partial<
  Pick<
    LimitsForm,
    | "maxOrderNotional"
    | "maxPositionNotional"
    | "maxLeverageBps"
    | "maxDailyLoss"
    | "maxDrawdownBps"
    | "expiresInLedgers"
  >
>;

export type OwnerAction =
  | { readonly kind: "deploy"; readonly limits: LimitsForm; readonly strategyKind: StrategyKind }
  | { readonly kind: "deposit"; readonly mandateId: ContractId; readonly amount: TokenAmount }
  | { readonly kind: "withdraw"; readonly mandateId: ContractId; readonly amount: TokenAmount | "all" }
  | { readonly kind: "set-mode"; readonly mandateId: ContractId; readonly to: Mode }
  | { readonly kind: "set-limits"; readonly mandateId: ContractId; readonly changes: LimitChanges }
  | { readonly kind: "kill"; readonly mandateId: ContractId }
  | { readonly kind: "unwind"; readonly mandateId: ContractId }
  | {
      readonly kind: "open-loan";
      readonly mandateId: ContractId;
      readonly pool: ContractId;
      readonly collateralAmount: TokenAmount;
      readonly borrowAmount: TokenAmount;
    }
  | {
      readonly kind: "close-loan";
      readonly mandateId: ContractId;
      readonly topUp: TokenAmount;
    }
  | {
      readonly kind: "recall-idle";
      readonly mandateId: ContractId;
      readonly pool: ContractId;
      readonly amount: TokenAmount | "all";
    }
  | {
      readonly kind: "adopt-loan";
      readonly mandateId: ContractId;
      readonly fromPool: ContractId;
      readonly toPool: ContractId;
      readonly debtLimit: TokenAmount;
    };

export type OwnerActionResult =
  | { readonly status: "submitted"; readonly tx: TxRecord; readonly mandateId?: ContractId }
  | {
      readonly status: "needs-signature";
      readonly xdr: string;
      readonly pendingActionId: string;
      readonly mandateId?: ContractId;
    };

export interface MandateConfigRecord {
  readonly mandateId: ContractId;
  readonly strategy: StrategyId;
  readonly strategyKind: StrategyKind;
  readonly runMode: RunMode;
  readonly lossLimits: LossLimits;
  readonly createdAt: UnixSeconds;
  readonly armedAtEquity: TokenAmount | null;
  /** What it made or lost before the Owner last let it trade. */
  readonly earlierPnl: TokenAmount;
  readonly totalIsWhole: boolean;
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
  readonly refinancer: ContractId;
  readonly adopter: ContractId | null;
  readonly collateralAsset: ContractId;
  readonly ai: ConsoleAiMeta;
}
