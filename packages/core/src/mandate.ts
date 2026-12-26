import { randomBytes } from "node:crypto";
import { Address as SdkAddress, Contract, Networks, Operation, xdr } from "@stellar/stellar-sdk";
import {
  MODES,
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseStrategyId,
  parseTokenAmount,
  type AccountId,
  type ContractId,
  type FeedId,
  type Lifecycle,
  type Limits,
  type LossLimits,
  type Mandate,
  type Mode,
  type Side,
  type StrategyId,
  type TokenAmount,
  type UnwindReason,
  type Venue,
} from "./domain.js";
import {
  MAX_I128,
  deriveContractId,
  scAddress,
  scBool,
  scBytes,
  scI128,
  scStruct,
  scSymbol,
  scU32,
  type Signer,
  type StellarClient,
  type TxSubmissionResult,
} from "./stellar.js";

export interface PerpVenueMetadata {
  readonly feedId: FeedId;
  readonly symbol: string;
}

export interface MandateDecodeOptions {
  readonly strategy?: StrategyId;
  readonly loss?: LossLimits;
  readonly perpMetadata?: Readonly<Record<string, PerpVenueMetadata>>;
  readonly defaultFeedId?: FeedId;
  readonly defaultSymbol?: string;
}

export const DEFAULT_LOSS_LIMITS: LossLimits = {
  maxDailyLoss: parseTokenAmount(50_000_000n), // 5.00 USDC
  maxDrawdownBps: parseBps(1_500), // 15%
};

export const DEFAULT_STRATEGY_ID: StrategyId = parseStrategyId("trend-follower");

export function modeToDiscriminant(mode: Mode): number {
  return MODES.indexOf(mode);
}

export function decodeMode(raw: unknown): Mode {
  if (typeof raw === "number") {
    const mode = MODES[raw];
    if (mode) return mode;
  }
  if (typeof raw === "bigint") {
    const mode = MODES[Number(raw)];
    if (mode) return mode;
  }
  const name = unwrapEnumName(raw);
  if (name && (MODES as readonly string[]).includes(name)) {
    return name as Mode;
  }
  throw new TypeError(`Invalid Mandate Mode value: ${JSON.stringify(raw)}`);
}

export function unwrapEnumName(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw) && typeof raw[0] === "string") return raw[0];
  if (typeof raw === "object") {
    const keys = Object.keys(raw as Record<string, unknown>);
    if (keys.length === 1 && keys[0]) return keys[0];
  }
  return null;
}

export function decodeLifecycle(raw: unknown): Lifecycle {
  const name = unwrapEnumName(raw);
  if (name === "Active" || name === "Killed" || name === "Unwound") {
    return name;
  }
  throw new TypeError(`Invalid Mandate Lifecycle value: ${JSON.stringify(raw)}`);
}

export function decodeUnwindReason(raw: unknown): UnwindReason | null {
  if (raw === null || raw === undefined) return null;
  const name = unwrapEnumName(raw);
  if (name === "Killed" || name === "Expired" || name === "HeartbeatLapsed") {
    return name;
  }
  throw new TypeError(`Invalid UnwindReason value: ${JSON.stringify(raw)}`);
}

export function decodeVenue(raw: unknown, opts: MandateDecodeOptions = {}): Venue {
  let tag: string | null = null;
  let addr: string | null = null;

  if (Array.isArray(raw) && typeof raw[0] === "string" && typeof raw[1] === "string") {
    tag = raw[0];
    addr = raw[1];
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.Perp === "string") {
      tag = "Perp";
      addr = obj.Perp;
    } else if (typeof obj.Lending === "string") {
      tag = "Lending";
      addr = obj.Lending;
    } else if (typeof obj.Refinancer === "string") {
      tag = "Refinancer";
      addr = obj.Refinancer;
    }
  }

  if (tag === "Perp" && addr) {
    const market = parseContractId(addr);
    const meta = opts.perpMetadata?.[market];
    const feedId =
      meta?.feedId ??
      opts.defaultFeedId ??
      parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
    const symbol = meta?.symbol ?? opts.defaultSymbol ?? "XLM-USD";
    return { kind: "perp", market, feedId, symbol };
  }
  if (tag === "Lending" && addr) {
    return { kind: "lending", pool: parseContractId(addr) };
  }
  if (tag === "Refinancer" && addr) {
    return { kind: "refinancer", receiver: parseContractId(addr) };
  }
  throw new TypeError(`Invalid Mandate Venue value: ${JSON.stringify(raw)}`);
}

export interface RawMandateLimits {
  readonly venues: readonly unknown[];
  readonly max_order_notional: bigint | string | number;
  readonly max_position_notional: bigint | string | number;
  readonly max_leverage_bps: number | bigint;
  readonly expires_at_ledger: number | bigint;
  readonly heartbeat_ledgers: number | bigint;
  readonly unwind_bounty: bigint | string | number;
}

export interface RawMandateState {
  readonly owner: string;
  readonly agent: string;
  readonly token: string;
  readonly router: string;
  readonly limits: RawMandateLimits;
  readonly mode: unknown;
  readonly lifecycle: unknown;
  readonly last_heartbeat_ledger: number | bigint;
}

export function parseMandateState(
  mandateId: ContractId,
  raw: RawMandateState,
  opts: MandateDecodeOptions = {},
): Mandate {
  const limits: Limits = {
    venues: raw.limits.venues.map((v) => decodeVenue(v, opts)),
    maxOrderNotional: parseTokenAmount(raw.limits.max_order_notional),
    maxPositionNotional: parseTokenAmount(raw.limits.max_position_notional),
    maxLeverageBps: parseBps(Number(raw.limits.max_leverage_bps)),
    expiresAtLedger: parseLedgerSeq(Number(raw.limits.expires_at_ledger)),
    heartbeatLedgers: Number(raw.limits.heartbeat_ledgers),
    unwindBounty: parseTokenAmount(raw.limits.unwind_bounty),
    loss: opts.loss ?? DEFAULT_LOSS_LIMITS,
  };

  return {
    id: mandateId,
    owner: parseAccountId(raw.owner),
    agent: parseAccountId(raw.agent),
    token: parseContractId(raw.token),
    router: parseContractId(raw.router),
    strategy: opts.strategy ?? DEFAULT_STRATEGY_ID,
    limits,
    mode: decodeMode(raw.mode),
    lifecycle: decodeLifecycle(raw.lifecycle),
    lastHeartbeatLedger: parseLedgerSeq(Number(raw.last_heartbeat_ledger)),
  };
}

export function encodeVenueScVal(venue: Venue): xdr.ScVal {
  if (venue.kind === "perp") {
    return xdr.ScVal.scvVec([scSymbol("Perp"), scAddress(venue.market)]);
  }
  if (venue.kind === "lending") {
    return xdr.ScVal.scvVec([scSymbol("Lending"), scAddress(venue.pool)]);
  }
  return xdr.ScVal.scvVec([scSymbol("Refinancer"), scAddress(venue.receiver)]);
}

export interface MandateLoanView {
  readonly pool: ContractId;
  readonly collateral: ContractId;
  readonly collateralAmount: TokenAmount;
  readonly debtAmount: TokenAmount;
}

export interface RawMandateLoanView {
  readonly pool: string;
  readonly collateral: string;
  readonly collateral_amount: bigint | string | number;
  readonly debt_amount: bigint | string | number;
}

export function decodeLoanView(raw: unknown): MandateLoanView | null {
  if (raw === null || raw === undefined) return null;
  const obj = raw as RawMandateLoanView;
  return {
    pool: parseContractId(obj.pool),
    collateral: parseContractId(obj.collateral),
    collateralAmount: parseTokenAmount(obj.collateral_amount),
    debtAmount: parseTokenAmount(obj.debt_amount),
  };
}

export function encodeLimitsScVal(limits: Limits): xdr.ScVal {
  return scStruct({
    expires_at_ledger: scU32(limits.expiresAtLedger),
    heartbeat_ledgers: scU32(limits.heartbeatLedgers),
    max_leverage_bps: scU32(limits.maxLeverageBps),
    max_order_notional: scI128(limits.maxOrderNotional),
    max_position_notional: scI128(limits.maxPositionNotional),
    unwind_bounty: scI128(limits.unwindBounty),
    venues: xdr.ScVal.scvVec(limits.venues.map(encodeVenueScVal)),
  });
}

export interface DeployMandateOptions {
  readonly owner: AccountId;
  readonly agent: AccountId;
  readonly token: ContractId;
  readonly router: ContractId;
  readonly limits: Limits;
  readonly wasmHash: string;
  readonly salt?: Uint8Array;
  readonly networkPassphrase?: string;
}

export function buildDeployMandateOperation(opts: DeployMandateOptions): {
  readonly op: xdr.Operation;
  readonly salt: Uint8Array;
  readonly mandateId: ContractId;
} {
  const salt = opts.salt ?? new Uint8Array(randomBytes(32));
  const wasmHashBytes = Buffer.from(opts.wasmHash, "hex");
  const mandateId = deriveContractId(opts.owner, salt, opts.networkPassphrase ?? Networks.TESTNET);
  const op = Operation.createCustomContract({
    address: new SdkAddress(opts.owner),
    wasmHash: wasmHashBytes,
    salt,
    constructorArgs: [
      scAddress(opts.owner),
      scAddress(opts.agent),
      scAddress(opts.token),
      scAddress(opts.router),
      encodeLimitsScVal(opts.limits),
    ],
  });
  return { op, salt, mandateId };
}

export interface OpenOrderArgs {
  readonly market: ContractId;
  readonly side: Side;
  readonly notional: TokenAmount;
  readonly margin: TokenAmount;
  readonly priceBound: bigint;
  readonly signedPrice: Uint8Array;
}

export interface ReduceOrderArgs {
  readonly market: ContractId;
  readonly side: Side;
  readonly notional: TokenAmount | "all";
  readonly priceBound: bigint;
  readonly signedPrice: Uint8Array;
}

export class MandateClient {
  readonly id: ContractId;
  private readonly stellar: StellarClient;
  private readonly decodeOpts: MandateDecodeOptions;
  private readonly contract: Contract;

  constructor(stellar: StellarClient, mandateId: ContractId, decodeOpts: MandateDecodeOptions = {}) {
    this.stellar = stellar;
    this.id = mandateId;
    this.decodeOpts = decodeOpts;
    this.contract = new Contract(mandateId);
  }

  async state(overrideOpts?: MandateDecodeOptions): Promise<Mandate> {
    const raw = await this.stellar.readContract<RawMandateState>(this.id, "state");
    return parseMandateState(this.id, raw, { ...this.decodeOpts, ...overrideOpts });
  }

  async unwindable(): Promise<UnwindReason | null> {
    const raw = await this.stellar.readContract<unknown>(this.id, "unwindable");
    return decodeUnwindReason(raw);
  }

  async idleBalance(tokenId?: ContractId): Promise<TokenAmount> {
    const token = tokenId ?? (await this.state()).token;
    return this.stellar.tokenBalance(token, this.id);
  }

  async loan(): Promise<MandateLoanView | null> {
    const raw = await this.stellar.readContract<RawMandateLoanView | null>(this.id, "loan");
    return decodeLoanView(raw);
  }

  async idleSupplied(pool: ContractId): Promise<TokenAmount> {
    const raw = await this.stellar.readContract<bigint>(this.id, "idle_supplied", scAddress(pool));
    return parseTokenAmount(raw);
  }

  buildDepositOp(amount: TokenAmount): xdr.Operation {
    return this.contract.call("deposit", scI128(amount));
  }

  buildWithdrawOp(amount: TokenAmount): xdr.Operation {
    return this.contract.call("withdraw", scI128(amount));
  }

  buildSetModeOp(callerAddress: AccountId, to: Mode): xdr.Operation {
    return this.contract.call("set_mode", scAddress(callerAddress), scU32(modeToDiscriminant(to)));
  }

  buildSetLimitsOp(limits: Limits): xdr.Operation {
    return this.contract.call("set_limits", encodeLimitsScVal(limits));
  }

  buildKillOp(): xdr.Operation {
    return this.contract.call("kill");
  }

  buildUnwindOp(
    callerAddress: AccountId,
    pricesByMarket: ReadonlyMap<ContractId, Uint8Array>,
  ): xdr.Operation {
    // Soroban ScVal map entries must be sorted by key.
    const entries = [...pricesByMarket.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([market, signed]) => new xdr.ScMapEntry({ key: scAddress(market), val: scBytes(signed) }));
    return this.contract.call("unwind", scAddress(callerAddress), xdr.ScVal.scvMap(entries));
  }

  buildSupplyIdleOp(pool: ContractId, amount: TokenAmount): xdr.Operation {
    return this.contract.call("supply_idle", scAddress(pool), scI128(amount));
  }

  buildRecallIdleOp(
    callerAddress: AccountId,
    pool: ContractId,
    amount: TokenAmount | "all",
  ): xdr.Operation {
    const rawAmount = amount === "all" ? MAX_I128 : amount;
    return this.contract.call("recall_idle", scAddress(callerAddress), scAddress(pool), scI128(rawAmount));
  }

  buildOpenFundedOp(pool: ContractId, args: OpenOrderArgs): xdr.Operation {
    return this.contract.call(
      "open_funded",
      scAddress(pool),
      scAddress(args.market),
      scBool(args.side === "long"),
      scI128(args.notional),
      scI128(args.margin),
      scI128(args.priceBound),
      scBytes(args.signedPrice),
    );
  }

  buildOpenLoanOp(
    pool: ContractId,
    collateral: ContractId,
    collateralAmount: TokenAmount,
    borrowAmount: TokenAmount,
  ): xdr.Operation {
    return this.contract.call(
      "open_loan",
      scAddress(pool),
      scAddress(collateral),
      scI128(collateralAmount),
      scI128(borrowAmount),
    );
  }

  buildCloseLoanOp(topUp: TokenAmount): xdr.Operation {
    return this.contract.call("close_loan", scI128(topUp));
  }

  buildRefinanceOp(toPool: ContractId, receiver: ContractId): xdr.Operation {
    return this.contract.call("refinance", scAddress(toPool), scAddress(receiver));
  }

  buildAdoptLoanOp(
    fromPool: ContractId,
    toPool: ContractId,
    receiver: ContractId,
    debtLimit: TokenAmount,
  ): xdr.Operation {
    return this.contract.call(
      "adopt_loan",
      scAddress(fromPool),
      scAddress(toPool),
      scAddress(receiver),
      scI128(debtLimit),
    );
  }

  async deposit(owner: Signer, amount: TokenAmount): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(owner, this.buildDepositOp(amount));
  }

  async withdraw(owner: Signer, amount: TokenAmount): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(owner, this.buildWithdrawOp(amount));
  }

  async setMode(caller: Signer, to: Mode): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(caller, this.buildSetModeOp(caller.address, to));
  }

  async setLimits(owner: Signer, limits: Limits): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(owner, this.buildSetLimitsOp(limits));
  }

  async setAgent(owner: Signer, agent: AccountId): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(owner, this.contract.call("set_agent", scAddress(agent)));
  }

  async heartbeat(agent: Signer): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(agent, this.contract.call("heartbeat"));
  }

  async open(agent: Signer, args: OpenOrderArgs): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(
      agent,
      this.contract.call(
        "open",
        scAddress(args.market),
        scBool(args.side === "long"),
        scI128(args.notional),
        scI128(args.margin),
        scI128(args.priceBound),
        scBytes(args.signedPrice),
      ),
    );
  }

  async openFunded(
    agent: Signer,
    pool: ContractId,
    args: OpenOrderArgs,
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(agent, this.buildOpenFundedOp(pool, args));
  }

  async supplyIdle(
    agent: Signer,
    pool: ContractId,
    amount: TokenAmount,
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(agent, this.buildSupplyIdleOp(pool, amount));
  }

  async recallIdle(
    caller: Signer,
    pool: ContractId,
    amount: TokenAmount | "all",
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(
      caller,
      this.buildRecallIdleOp(caller.address, pool, amount),
    );
  }

  async openLoan(
    owner: Signer,
    pool: ContractId,
    collateral: ContractId,
    collateralAmount: TokenAmount,
    borrowAmount: TokenAmount,
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(
      owner,
      this.buildOpenLoanOp(pool, collateral, collateralAmount, borrowAmount),
    );
  }

  async closeLoan(owner: Signer, topUp: TokenAmount): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(owner, this.buildCloseLoanOp(topUp));
  }

  async refinance(
    agent: Signer,
    toPool: ContractId,
    receiver: ContractId,
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(agent, this.buildRefinanceOp(toPool, receiver));
  }

  async adoptLoan(
    owner: Signer,
    fromPool: ContractId,
    toPool: ContractId,
    receiver: ContractId,
    debtLimit: TokenAmount,
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(
      owner,
      this.buildAdoptLoanOp(fromPool, toPool, receiver, debtLimit),
    );
  }

  async openUnchecked(agent: Signer, args: OpenOrderArgs): Promise<TxSubmissionResult> {
    return this.stellar.landFailingInvocation(agent, {
      validTemplateOp: this.contract.call("state"),
      contractId: this.id,
      fnName: "open",
      fnArgs: [
        scAddress(args.market),
        scBool(args.side === "long"),
        scI128(args.notional),
        scI128(args.margin),
        scI128(args.priceBound),
        scBytes(args.signedPrice),
      ],
    });
  }

  async reduce(agent: Signer, args: ReduceOrderArgs): Promise<TxSubmissionResult> {
    const notional = args.notional === "all" ? MAX_I128 : args.notional;
    return this.stellar.submitOperation(
      agent,
      this.contract.call(
        "reduce",
        scAddress(args.market),
        scBool(args.side === "long"),
        scI128(notional),
        scI128(args.priceBound),
        scBytes(args.signedPrice),
      ),
    );
  }

  async cancel(agent: Signer, market: ContractId, orderId: number): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(
      agent,
      this.contract.call("cancel", scAddress(market), scU32(orderId)),
    );
  }

  async kill(owner: Signer): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(owner, this.buildKillOp());
  }

  async unwind(
    caller: Signer,
    pricesByMarket: ReadonlyMap<ContractId, Uint8Array>,
  ): Promise<TxSubmissionResult> {
    return this.stellar.submitOperation(caller, this.buildUnwindOp(caller.address, pricesByMarket));
  }
}
