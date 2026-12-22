import type {
  AccountId,
  Bps,
  ContractId,
  Lifecycle,
  LossLimits,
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

export type StrategyHealth = "ok" | "warning" | "critical" | "flat";

export interface StrategyRow {
  readonly mandateId: ContractId;
  readonly strategy: StrategyId;
  readonly strategyKind: StrategyKind;
  readonly runMode: RunMode;
  readonly mode: Mode;
  readonly lifecycle: Lifecycle;
  readonly unwindable: UnwindReason | null;
  readonly equity: TokenAmount;
  readonly pnl: TokenAmount;
  readonly position: PositionRow | null;
  readonly health: StrategyHealth;
  readonly heartbeat: HeartbeatView;
  readonly agentRunning: boolean;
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
  readonly explorerUrl: string;
}

export interface ConsoleState {
  readonly network: "testnet";
  readonly runMode: RunMode;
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
}

export type OwnerAction =
  | { readonly kind: "deploy"; readonly limits: LimitsForm; readonly strategyKind: StrategyKind }
  | { readonly kind: "deposit"; readonly mandateId: ContractId; readonly amount: TokenAmount }
  | { readonly kind: "set-mode"; readonly mandateId: ContractId; readonly to: Mode }
  | { readonly kind: "kill"; readonly mandateId: ContractId };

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
}
