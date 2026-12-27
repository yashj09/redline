import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  BLEND_TESTNET_ORACLE,
  BLEND_TESTNET_POOLS,
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  Clock,
  DEFAULT_HEDGE_RELEASE_HEALTH,
  DEFAULT_HEDGE_TRIGGER_HEALTH,
  DEFAULT_LOSS_LIMITS,
  JsonlDecisionSink,
  JsonlHeartbeatSink,
  LiveHeartbeatController,
  MandateClient,
  SimulationError,
  PORTAGE_TESTNET_RECEIVER,
  Runner,
  errorMessage,
  STROOPS,
  SimulatedVenueAdapter,
  StellarClient,
  SwitchablePriceSource,
  TESTNET_USDC_ASSET,
  TESTNET_XLM_SAC,
  adjustRiskStateForCashFlow,
  apr7ToPercent,
  blendAvailableLiquidity,
  blendBorrowApr,
  blendPoolName,
  blendSupplyApr,
  buildAdoptPlan,
  buildDeployMandateOperation,
  buildRefinancePlan,
  collateralValueUsdc,
  computeEquity,
  computePriceBound,
  contractError,
  hedgeCoveragePct,
  createEphemeralSigner,
  assertTestnet,
  STRATEGIES,
  defaultDecisionsPath,
  defaultHeartbeatsPath,
  defaultPerpVenueFromDeployment,
  defaultRiskStatePath,
  deriveContractId,
  explainDecision,
  fetchLiveXlmPrice,
  fundDemoAccountWithBlend,
  fundFriendbot,
  heartbeatIntervalLedgers,
  initRiskState,
  keypairSigner,
  loadDeploymentRecord,
  loadReportSignerSeed,
  loadRiskStateFile,
  loanHealth,
  loanNetValueUsdc,
  measureLoss,
  parseAccountId,
  parseBps,
  parseContractId,
  parseLedgerSeq,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  perpMetadataFromDeployment,
  readBlendOraclePrice18,
  readBlendPoolConfig,
  readBlendReserve,
  readLatestSignedReport,
  readMandateIdleSupplies,
  readMandateLoanSnapshot,
  readRecentDecisions,
  readWalletLoans,
  readZenexPositions,
  saveRiskStateFile,
  stellarCliSigner,
  toSubmittedOutcome,
  txExplorerUrl,
  unrealizedPnl,
  withdrawableNow,
  type AccountId,
  type Bps,
  type ContractId,
  type Decision,
  type DeploymentRecord,
  type ExplainableDecision,
  type HeartbeatController,
  type HeartbeatRecord,
  type IdleSupply,
  type Intent,
  type Lifecycle,
  type Limits,
  type LoanSnapshot,
  type LossLimits,
  type Mandate,
  type Mode,
  type Observation,
  type Outcome,
  type PositionView,
  type Price18,
  type PriceTick,
  type RunMode,
  type SignedReportRecord,
  type Signer,
  type StrategyKind,
  type TokenAmount,
  type TxHash,
  type UnwindReason,
  type Venue,
  type Verdict,
} from "@redline/core";
import { Keypair, Networks, type xdr } from "@stellar/stellar-sdk";
import {
  ExplanationQueue,
  aiMetaFromResolution,
  draftMandate,
  resolveAi,
  rewriteDecisionExplanation,
  validateLimitsForm,
  type AiResolution,
  type Explanation,
  type MandateDraftResult,
} from "./ai/index.js";
import {
  dispatchOwnerAction,
  type OwnerActionBuilderMap,
  type PendingOwnerSubmission,
} from "./owner-signer.js";
import {
  appendMandateExplanation,
  appendMandateTx,
  demoOwnerPath,
  listStoredMandateConfigs,
  loadKeypairFile,
  readMandateExplanations,
  readMandateTxs,
  saveDemoOwner,
  saveKeypairFile,
  saveMandateConfig,
} from "./store.js";
import { createFreshReader } from "./refresh.js";
import type {
  AdoptPlanEntryView,
  AdoptPlanResponseView,
  ConsoleMeta,
  ConsoleState,
  DecisionExplanation,
  ExplanationEventData,
  FeedView,
  IdleSupplyRow,
  LendingView,
  LimitChanges,
  LimitsForm,
  LoanRow,
  MandateConfigRecord,
  OwnerAction,
  OwnerActionResult,
  OwnerSignerKind,
  PositionRow,
  RefinancePlanView,
  StrategyHealth,
  StrategyRow,
  TxRecord,
  UsageView,
} from "./types.js";

export type AgentEvent =
  | { readonly event: "state"; readonly data: ConsoleState }
  | { readonly event: "tick"; readonly data: FeedView }
  | { readonly event: "decision"; readonly data: Decision & { readonly explanation: DecisionExplanation } }
  | { readonly event: "explanation"; readonly data: ExplanationEventData }
  | { readonly event: "tx"; readonly data: TxRecord };

export class StrategyConflict extends Error {}
export class AiDisabledError extends Error {}
export class LimitsValidationError extends Error {}
export class DecisionNotFoundError extends Error {}

/** Paper mode runs fast so a visitor sees the 30 s lock and the check-in window play out. */
const PAPER_CLOCK_SPEED = 10;
const PAPER_LEDGER_MS = 5_000;

const DEFAULT_FORCE_NOTIONAL = 100_000_000n; // 10 USDC
const DEFAULT_FORCE_MARGIN = 30_000_000n; // 3 USDC

const DEMO_LIMITS: LimitsForm = {
  ...defaultLimitsForm(),
  maxOrderNotional: parseTokenAmount(200_000_000n), // 20 USDC
};
const DEMO_DEPOSIT = parseTokenAmount(200_000_000n); // 20 USDC
/** The scripted price that practice agents trade on. */
const PRACTICE_MARKET = "practice";
/** Actions that make the demo Mandate the Owner's own, so the next demo leaves it alone. */
const OWNED_BY: ReadonlySet<OwnerAction["kind"]> = new Set(["set-limits", "deposit", "withdraw"]);

export interface ForceOpenOrder {
  readonly notional?: TokenAmount;
  readonly leverageBps?: Bps;
}

interface StrangerUnwind {
  readonly tx: TxRecord;
  readonly reason: UnwindReason;
  readonly stranger: AccountId;
  readonly ownerBalanceBefore: TokenAmount;
  readonly ownerBalanceAfter: TokenAmount;
  readonly returnedToOwner: TokenAmount;
  readonly bountyPaid: TokenAmount;
}

export interface AgentEngineOptions {
  readonly repoRoot: string;
  readonly runMode: "paper" | "live";
  /** Defaults to 10x in paper mode. Live mode only accepts real speed. */
  readonly clock?: Clock;
  readonly tickIntervalMs?: number;
  readonly pollStateMs?: number;
  readonly aiEnv?: NodeJS.ProcessEnv;
  readonly explanationTimeoutMs?: number;
}

interface ManagedMandate {
  config: MandateConfigRecord;
  mandate: Mandate;
  idleBalance: TokenAmount;
  idleSupplies: readonly IdleSupply[];
  loan: LoanSnapshot | null;
  positions: readonly PositionView[];
  unwindable: UnwindReason | null;
  client?: MandateClient;
  simAdapter?: SimulatedVenueAdapter;
  heartbeatSending: boolean;
  runner: Runner<unknown> | null;
  runnerAbort: AbortController | null;
  runnerPromise: Promise<unknown> | null;
  heartbeatController: HeartbeatController | null;
  agentError: string | null;
}

interface PoolRateCache {
  readonly supplyAprPct: number;
  readonly borrowAprPct: number;
}

function syntheticPaperHash(seed: string): TxHash {
  return parseTxHash(createHash("sha256").update(`${seed}:${Date.now()}:${randomBytes(8).toString("hex")}`).digest("hex"));
}

function formatIntentLabel(intent: Intent): string {
  switch (intent.kind) {
    case "open":
      return intent.fundFrom ? `open_funded ${intent.side}` : `open ${intent.side}`;
    case "reduce":
      return `reduce ${intent.side}`;
    case "set-mode":
      return `set_mode(${intent.to})`;
    case "supply-idle":
      return `supply_idle`;
    case "recall-idle":
      return `recall_idle`;
    case "refinance":
      return `refinance`;
    case "hold":
      return "hold";
  }
}

/** The page adds these up, so it asks for all of them. Deciding to do nothing is far more common, and stays at 500. */
const MOST_ACTED = 5_000;

const pnlSinceArmed = ({ armedAtEquity }: MandateConfigRecord, equity: TokenAmount): TokenAmount =>
  parseTokenAmount(armedAtEquity === null ? 0n : equity - armedAtEquity);

function computeStrategyHealth(
  mode: Mode,
  lifecycle: Lifecycle,
  positions: readonly PositionView[],
  { dailyLoss, drawdownBps }: UsageView,
  lossLimits: LossLimits,
  tick: PriceTick | null,
): StrategyHealth {
  if (lifecycle !== "Active") return "critical";
  if (positions.length === 0) return "flat";
  if (mode !== "Normal") return "critical";

  let worstMarginLossPct = 0;
  if (tick) {
    for (const p of positions) {
      if (p.margin > 0n) {
        const upnl = unrealizedPnl(p, tick);
        if (upnl < 0n) {
          const pct = Number((-upnl * 100n) / p.margin);
          if (pct > worstMarginLossPct) worstMarginLossPct = pct;
        }
      }
    }
  }

  if (
    drawdownBps >= Math.floor(lossLimits.maxDrawdownBps * 0.8) ||
    dailyLoss >= (lossLimits.maxDailyLoss * 8n) / 10n ||
    worstMarginLossPct >= 50
  ) {
    return "critical";
  }
  if (
    drawdownBps >= Math.floor(lossLimits.maxDrawdownBps * 0.4) ||
    dailyLoss >= (lossLimits.maxDailyLoss * 4n) / 10n ||
    worstMarginLossPct >= 20
  ) {
    return "warning";
  }
  return "ok";
}

export class AgentEngine {
  readonly repoRoot: string;
  readonly runMode: "paper" | "live";
  readonly deployment: DeploymentRecord;
  readonly venue: Extract<Venue, { kind: "perp" }>;
  readonly priceSource: SwitchablePriceSource;

  private readonly clock: Clock;
  private readonly tickIntervalMs: number;
  private readonly pollStateMs: number;
  private readonly stellar: StellarClient | null;
  private readonly reportSignerSeed: Uint8Array | null;
  private readonly ai: AiResolution;
  private readonly explanationTimeoutMs: number;
  private readonly explanationQueue: ExplanationQueue | null;
  private readonly explanations = new Map<ContractId, Map<string, Explanation>>();
  private readonly listeners = new Set<(ev: AgentEvent) => void>();

  private agentSigner: Signer | null = null;
  private agentAddress!: AccountId;
  private owner: { address: AccountId; kind: OwnerSignerKind } | null = null;
  private demoOwnerSigner: Signer | null = null;
  private ownerUsdcBalance: TokenAmount | null = null;

  private readonly mandates = new Map<ContractId, ManagedMandate>();
  private readonly txs: TxRecord[] = [];
  private readonly pendingWalletActions = new Map<string, PendingOwnerSubmission>();

  private currentLedger = 1_000;
  private latestTick: PriceTick | null = null;
  private latestReport: SignedReportRecord | null = null;
  private blendOracleXlmPrice: Price18 | null = null;
  private readonly poolRates = new Map<ContractId, PoolRateCache>();

  private feedUnsub: (() => void) | null = null;
  private stateTimer: ReturnType<typeof setInterval> | null = null;
  private ownerActionsRunning = 0;
  private stopPaperLedger: (() => void) | null = null;
  private demoMandateId: ContractId | null = null;
  private demoStarting: Promise<ContractId> | null = null;
  private readonly liveState = createFreshReader(() => this.readLiveState());

  constructor(options: AgentEngineOptions) {
    this.repoRoot = options.repoRoot;
    this.runMode = options.runMode;
    this.clock = options.clock ?? new Clock(this.runMode === "paper" ? PAPER_CLOCK_SPEED : 1);
    if (this.runMode === "live" && this.clock.speed !== 1) {
      throw new RangeError(`Live mode runs in real time, got clock speed ${this.clock.speed}`);
    }
    this.tickIntervalMs = options.tickIntervalMs ?? 5_000;
    this.pollStateMs = options.pollStateMs ?? 4_000;
    this.ai = resolveAi(options.aiEnv ?? process.env);
    this.explanationTimeoutMs = options.explanationTimeoutMs ?? 20_000;
    this.explanationQueue =
      this.ai.kind === "on"
        ? new ExplanationQueue({
            model: this.ai.model,
            timeoutMs: this.explanationTimeoutMs,
            onReady: (mandateId, decisionId, explanation) => {
              this.saveExplanation(mandateId, decisionId, explanation);
              this.emit({
                event: "explanation",
                data: { mandateId, decisionId, explanation },
              });
            },
            onError: (err, decisionId) => {
              console.error(
                `[agent] AI explanation skipped for ${decisionId}: ${errorMessage(err)}`,
              );
            },
          })
        : null;

    const deployPath = resolve(this.repoRoot, "deployments/testnet.json");
    if (!existsSync(deployPath)) {
      throw new Error(`Deployment record not found: ${deployPath}`);
    }
    this.deployment = loadDeploymentRecord(deployPath);
    this.venue = defaultPerpVenueFromDeployment(this.deployment);

    this.priceSource = new SwitchablePriceSource({
      intervalMs: this.tickIntervalMs,
      clock: this.clock,
      onError: (err) => {
        console.error(`[agent] price feed error: ${errorMessage(err)}`);
      },
    });

    if (this.runMode === "live") {
      const reportPath =
        process.env.REDLINE_REPORT_SIGNER_FILE ??
        resolve(this.repoRoot, ".local/report-signer.json");
      if (!existsSync(reportPath)) {
        throw new Error(
          `Missing report signer file at ${reportPath}. Set REDLINE_REPORT_SIGNER_FILE or place .local/report-signer.json before starting in live mode.`,
        );
      }
      this.reportSignerSeed = loadReportSignerSeed(reportPath);
      this.stellar = new StellarClient();
    } else {
      this.reportSignerSeed = null;
      this.stellar = null;
    }
  }

  subscribe(fn: (ev: AgentEvent) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(ev: AgentEvent): void {
    for (const fn of this.listeners) {
      fn(ev);
    }
  }

  private recordTx(tx: TxRecord): void {
    this.txs.unshift(tx);
    if (this.txs.length > 200) {
      this.txs.length = 200;
    }
    appendMandateTx(this.repoRoot, tx);
    this.emit({ event: "tx", data: tx });
  }

  private emitState(): void {
    this.emit({ event: "state", data: this.getState() });
  }

  async init(): Promise<void> {
    if (this.runMode === "live") {
      await this.initLiveIdentity();
      await this.restoreStoredMandates();
    } else {
      this.agentAddress = parseAccountId(Keypair.random().publicKey());
      this.currentLedger = 1_000;
    }

    this.feedUnsub = this.priceSource.subscribe(this.venue.feedId, (tick) => {
      this.latestTick = tick;
      const feedView: FeedView = {
        source: tick.source,
        ...(tick.scenario ? { scenario: tick.scenario } : {}),
        price: tick.price,
        observedAt: tick.observedAt,
      };
      this.emit({ event: "tick", data: feedView });
      this.emitState();
    });

    if (this.runMode === "live") {
      await this.refreshLiveState();
      this.stateTimer = setInterval(() => {
        if (!this.liveState.busy && this.ownerActionsRunning === 0) void this.refreshLiveState();
      }, this.pollStateMs);
    } else {
      this.stopPaperLedger = this.clock.every(PAPER_LEDGER_MS, () => this.advancePaperLedger());
    }
  }

  async shutdown(): Promise<void> {
    if (this.stateTimer) {
      clearInterval(this.stateTimer);
      this.stateTimer = null;
    }
    this.stopPaperLedger?.();
    this.stopPaperLedger = null;
    this.feedUnsub?.();
    this.feedUnsub = null;
    this.explanationQueue?.stop();

    const stops: Promise<void>[] = [];
    for (const id of this.mandates.keys()) {
      stops.push(this.stopAgent(id).catch(() => {}));
    }
    await Promise.all(stops);
  }

  private async initLiveIdentity(): Promise<void> {
    const stellar = this.stellar!;
    const agentIdentity = process.env.AGENT_IDENTITY?.trim();
    if (agentIdentity) {
      this.agentSigner = stellarCliSigner(agentIdentity);
      this.agentAddress = this.agentSigner.address;
    } else {
      const keyPath = resolve(this.repoRoot, ".local/agent-key.json");
      let kp = loadKeypairFile(keyPath);
      if (!kp) {
        kp = Keypair.random();
        const addr = parseAccountId(kp.publicKey());
        console.log(`[agent] Generating and funding local agent key ${addr} via Friendbot...`);
        await fundFriendbot(addr);
        saveKeypairFile(keyPath, kp);
      } else {
        const addr = parseAccountId(kp.publicKey());
        try {
          await stellar.server.getAccount(addr);
        } catch {
          console.log(`[agent] Funding local agent key ${addr} via Friendbot...`);
          await fundFriendbot(addr);
        }
      }
      this.agentSigner = keypairSigner(kp);
      this.agentAddress = this.agentSigner.address;
    }

    const signer = this.savedDemoOwner();
    if (signer) {
      try {
        await stellar.server.getAccount(signer.address);
        this.demoOwnerSigner = signer;
        this.owner = { address: signer.address, kind: "demo" };
      } catch {
        // Account no longer exists on testnet (e.g. after a reset); wait for user to create one.
      }
    }

    const latest = await stellar.latestLedger();
    this.currentLedger = latest.sequence;
  }

  private async restoreStoredMandates(): Promise<void> {
    const stellar = this.stellar!;
    const configs = listStoredMandateConfigs(this.repoRoot, this.runMode);
    for (const config of configs) {
      const client = this.mandateClient(config);
      try {
        const [mandate, unwindable] = await Promise.all([client.state(), client.unwindable()]);
        const lendingPools = mandate.limits.venues
          .filter((v): v is Extract<Venue, { kind: "lending" }> => v.kind === "lending")
          .map((v) => v.pool);
        const [idleBalance, positions, idleSupplies, loan] = await Promise.all([
          client.idleBalance(mandate.token),
          readZenexPositions(stellar, this.venue, config.mandateId),
          lendingPools.length > 0 ? readMandateIdleSupplies(client, lendingPools) : Promise.resolve([]),
          lendingPools.length > 0
            ? readMandateLoanSnapshot(stellar, client, mandate.token, this.clock.now()).catch(() => null)
            : Promise.resolve(null),
        ]);
        this.mandates.set(config.mandateId, {
          config,
          mandate,
          idleBalance,
          idleSupplies,
          loan,
          positions,
          unwindable,
          client,
          heartbeatSending: true,
          runner: null,
          runnerAbort: null,
          runnerPromise: null,
          heartbeatController: null,
          agentError: null,
        });
        const storedTxs = readMandateTxs(this.repoRoot, config.mandateId, 50);
        for (const tx of storedTxs) {
          this.txs.push(tx);
        }
        const savedReport = readLatestSignedReport(defaultDecisionsPath(this.repoRoot, config.mandateId));
        if (savedReport && (!this.latestReport || savedReport.observedAt > this.latestReport.observedAt)) {
          this.latestReport = savedReport;
        }
      } catch {
        // Skip contracts that no longer exist on testnet.
      }
    }
    this.txs.sort((a, b) => b.at - a.at);
    if (this.txs.length > 200) this.txs.length = 200;
  }

  private advancePaperLedger(): void {
    this.currentLedger += 1;
    let changed = false;
    for (const entry of this.mandates.values()) {
      const adapter = entry.simAdapter;
      if (!adapter) continue;
      if (
        entry.runner &&
        entry.heartbeatSending &&
        adapter.lifecycle === "Active" &&
        this.currentLedger - entry.mandate.lastHeartbeatLedger >=
          heartbeatIntervalLedgers(entry.mandate.limits.heartbeatLedgers)
      ) {
        entry.mandate = {
          ...entry.mandate,
          lastHeartbeatLedger: parseLedgerSeq(this.currentLedger),
        };
        changed = true;
      }
      const nextUnwindable = this.computePaperUnwindable(entry);
      if (nextUnwindable !== entry.unwindable) {
        entry.unwindable = nextUnwindable;
        changed = true;
      }
    }
    if (changed) {
      this.emitState();
    }
  }

  private computePaperUnwindable(entry: ManagedMandate): UnwindReason | null {
    const { lifecycle } = entry.mandate;
    if (lifecycle === "Unwound") return null;
    if (lifecycle === "Killed") return "Killed";
    if (this.currentLedger >= entry.mandate.limits.expiresAtLedger) return "Expired";
    if (this.currentLedger > entry.mandate.lastHeartbeatLedger + entry.mandate.limits.heartbeatLedgers) {
      return "HeartbeatLapsed";
    }
    return null;
  }

  /** Copies the practice Mandate in one step, so that no state shows a trade's money without its position. */
  private syncPaper(entry: ManagedMandate, adapter: SimulatedVenueAdapter): void {
    entry.idleBalance = adapter.idleBalance;
    entry.idleSupplies = adapter.idleSupplies;
    entry.loan = adapter.loan;
    entry.positions = adapter.held;
    entry.mandate = { ...entry.mandate, mode: adapter.mode, lifecycle: adapter.lifecycle };
    entry.unwindable = this.computePaperUnwindable(entry);
  }

  private async refreshEntry(entry: ManagedMandate): Promise<void> {
    if (entry.simAdapter) this.syncPaper(entry, entry.simAdapter);
    else await this.refreshLiveState();
  }

  async refreshLiveState(): Promise<void> {
    if (this.runMode !== "live") return;
    await this.liveState.refresh();
  }

  private async readLiveState(): Promise<void> {
    if (!this.stellar) return;
    try {
      const stellar = this.stellar;
      const tokenId = parseContractId(this.deployment.token);
      const latest = await stellar.latestLedger();
      this.currentLedger = latest.sequence;

      if (this.owner) {
        try {
          this.ownerUsdcBalance = await stellar.tokenBalance(tokenId, this.owner.address);
        } catch {
          // Owner may not have a USDC trustline yet when using an unfunded wallet.
        }
      }

      for (const entry of this.mandates.values()) {
        if (!entry.client) continue;
        try {
          const [mandate, unwindable] = await Promise.all([
            entry.client.state(),
            entry.client.unwindable(),
          ]);
          const lendingPools = mandate.limits.venues
            .filter((v): v is Extract<Venue, { kind: "lending" }> => v.kind === "lending")
            .map((v) => v.pool);
          const [idleBalance, positions, idleSupplies, loan] = await Promise.all([
            entry.client.idleBalance(mandate.token),
            readZenexPositions(stellar, this.venue, entry.config.mandateId),
            lendingPools.length > 0
              ? readMandateIdleSupplies(entry.client, lendingPools).catch(() => entry.idleSupplies)
              : Promise.resolve([]),
            lendingPools.length > 0
              ? readMandateLoanSnapshot(stellar, entry.client, mandate.token, latest.closeTime).catch(
                  () => entry.loan,
                )
              : Promise.resolve(null),
          ]);
          entry.mandate = mandate;
          entry.unwindable = unwindable;
          entry.idleBalance = idleBalance;
          entry.idleSupplies = idleSupplies;
          entry.loan = loan;
          entry.positions = positions;
        } catch (err) {
          console.error(
            `[agent] refresh mandate ${entry.config.mandateId} error: ${errorMessage(err)}`,
          );
        }
      }

      const anyLending = [...this.mandates.values()].some((m) =>
        m.mandate.limits.venues.some((v) => v.kind === "lending"),
      );
      if (anyLending) {
        await this.refreshBlendRates(stellar, tokenId);
      }
      this.emitState();
    } catch (err) {
      console.error(`[agent] refresh state error: ${errorMessage(err)}`);
    }
  }

  private async refreshBlendRates(stellar: StellarClient, usdcSac: ContractId): Promise<void> {
    try {
      const [oraclePx, ...poolEntries] = await Promise.all([
        readBlendOraclePrice18(stellar, BLEND_TESTNET_ORACLE, TESTNET_XLM_SAC).catch(
          () => this.blendOracleXlmPrice,
        ),
        ...BLEND_TESTNET_POOLS.map(async (p) => {
          const [cfg, usdcRes] = await Promise.all([
            readBlendPoolConfig(stellar, p.id),
            readBlendReserve(stellar, p.id, usdcSac),
          ]);
          return {
            id: p.id,
            supplyAprPct: apr7ToPercent(blendSupplyApr(usdcRes, cfg.backstopRate)),
            borrowAprPct: apr7ToPercent(blendBorrowApr(usdcRes)),
          };
        }),
      ]);
      this.blendOracleXlmPrice = oraclePx;
      for (const p of poolEntries) {
        this.poolRates.set(p.id, {
          supplyAprPct: p.supplyAprPct,
          borrowAprPct: p.borrowAprPct,
        });
      }
    } catch {
      // Non-fatal: keep last cached Blend rates.
    }
  }

  private async currentTick(): Promise<PriceTick> {
    return this.latestTick ?? fetchLiveXlmPrice(this.venue.feedId, { now: () => this.clock.now() });
  }

  private riskStatePath(mandateId: ContractId): string {
    return defaultRiskStatePath(defaultDecisionsPath(this.repoRoot, mandateId));
  }

  private equityOf({ idleBalance, idleSupplies, loan, positions }: ManagedMandate): TokenAmount {
    if (this.latestTick) return computeEquity(idleBalance, positions, this.latestTick, { idleSupplies, loan });
    return parseTokenAmount(
      idleBalance +
        idleSupplies.reduce((sum, s) => sum + s.amount, 0n) +
        positions.reduce((sum, p) => sum + p.margin, 0n),
    );
  }

  /** The runner's own loss figures at the latest price. An unwound Mandate has nothing at risk. */
  private measureUsage(entry: ManagedMandate, equity: TokenAmount): UsageView {
    const inMarket = entry.positions.reduce((sum, p) => sum + p.notional, 0n);
    const margin = entry.positions.reduce((sum, p) => sum + p.margin, 0n);
    const risk = entry.runner?.getRiskState() ?? loadRiskStateFile(this.riskStatePath(entry.config.mandateId));
    const { dailyLoss, drawdownBps } =
      risk && entry.mandate.lifecycle !== "Unwound"
        ? measureLoss(risk, equity, this.clock.now())
        : { dailyLoss: parseTokenAmount(0n), drawdownBps: 0 };
    return {
      inMarket: parseTokenAmount(inMarket),
      leverageBps: margin > 0n ? Number((inMarket * 10_000n) / margin) : 0,
      dailyLoss,
      drawdownBps,
    };
  }

  getMeta(): ConsoleMeta {
    return {
      network: "testnet",
      runMode: this.runMode,
      market: this.venue.market,
      symbol: this.venue.symbol,
      feedId: this.venue.feedId,
      token: parseContractId(this.deployment.token),
      router: parseContractId(this.deployment.contracts.router),
      agentAddress: this.agentAddress,
      ownerUsdcBalance: this.ownerUsdcBalance,
      currentLedger: this.currentLedger,
      lendingPools: BLEND_TESTNET_POOLS.map((p) => ({ id: p.id, name: p.name })),
      refinancer: PORTAGE_TESTNET_RECEIVER,
      adopter: this.deployment.contracts.adopter
        ? parseContractId(this.deployment.contracts.adopter)
        : null,
      collateralAsset: TESTNET_XLM_SAC,
      ai: aiMetaFromResolution(this.ai),
    };
  }

  getMandate(mandateId: ContractId): Mandate | undefined {
    return this.mandates.get(mandateId)?.mandate;
  }

  async draftLimits(prompt: string, signal?: AbortSignal): Promise<MandateDraftResult> {
    if (this.ai.kind === "off") {
      throw new AiDisabledError(this.ai.reason);
    }
    return draftMandate(this.ai.model, prompt, {
      isLiveMode: this.runMode === "live",
      signal,
    });
  }

  private buildLendingView(entry: ManagedMandate): LendingView {
    const allowedPools = entry.mandate.limits.venues
      .filter((v): v is Extract<Venue, { kind: "lending" }> => v.kind === "lending")
      .map((v) => ({ id: v.pool, name: blendPoolName(v.pool) }));
    const refinancerVenue = entry.mandate.limits.venues.find(
      (v): v is Extract<Venue, { kind: "refinancer" }> => v.kind === "refinancer",
    );
    const enabled = this.runMode === "live" && allowedPools.length > 0;
    const idleSupplies: IdleSupplyRow[] = entry.idleSupplies.map((s) => ({
      pool: s.pool,
      poolName: blendPoolName(s.pool),
      amount: s.amount,
      supplyAprPct: this.poolRates.get(s.pool)?.supplyAprPct ?? null,
    }));
    const totalIdleSupplied = parseTokenAmount(
      entry.idleSupplies.reduce((acc, s) => acc + s.amount, 0n),
    );
    const shortPos = entry.positions.find((p) => p.side === "short");
    const loan: LoanRow | null = entry.loan
      ? {
          pool: entry.loan.pool,
          poolName: blendPoolName(entry.loan.pool),
          collateral: entry.loan.collateral,
          collateralAmount: entry.loan.collateralAmount,
          debt: entry.loan.debt,
          cFactor: entry.loan.cFactor,
          lFactor: entry.loan.lFactor,
          healthFeed: this.latestTick ? loanHealth(entry.loan, this.latestTick.price) : null,
          healthBlend: this.blendOracleXlmPrice
            ? loanHealth(entry.loan, this.blendOracleXlmPrice)
            : null,
          borrowAprPct: this.poolRates.get(entry.loan.pool)?.borrowAprPct ?? null,
          triggerHealth: DEFAULT_HEDGE_TRIGGER_HEALTH,
          releaseHealth: DEFAULT_HEDGE_RELEASE_HEALTH,
          collateralDeltaUsdc: this.latestTick
            ? collateralValueUsdc(entry.loan.collateralAmount, this.latestTick.price)
            : null,
          hedgeShortNotional: shortPos?.notional ?? parseTokenAmount(0n),
          hedgeCoveragePct: hedgeCoveragePct(entry.loan, shortPos),
        }
      : null;

    return {
      enabled,
      refinancerEnabled: enabled && Boolean(refinancerVenue),
      allowedPools,
      refinancer: refinancerVenue?.receiver ?? null,
      liquidUsdc: entry.idleBalance,
      idleSupplies,
      totalIdleSupplied,
      loan,
    };
  }

  getState(): ConsoleState {
    const strategies: StrategyRow[] = [];
    for (const entry of this.mandates.values()) {
      const { mode, lifecycle } = entry.mandate;
      const equity = this.equityOf(entry);
      const usage = this.measureUsage(entry, equity);
      const pnl = pnlSinceArmed(entry.config, equity);

      const firstPos = entry.positions[0] ?? null;
      const position: PositionRow | null = firstPos
        ? {
            side: firstPos.side,
            notional: firstPos.notional,
            margin: firstPos.margin,
            entryPrice: firstPos.entryPrice,
            unrealizedPnl: parseTokenAmount(
              this.latestTick ? unrealizedPnl(firstPos, this.latestTick) : 0n,
            ),
            unlocksAt: firstPos.unlocksAt,
          }
        : null;

      const health = computeStrategyHealth(
        mode,
        lifecycle,
        entry.positions,
        usage,
        entry.config.lossLimits,
        this.latestTick,
      );

      strategies.push({
        mandateId: entry.config.mandateId,
        strategy: entry.config.strategy,
        strategyKind: entry.config.strategyKind,
        runMode: entry.config.runMode,
        mode,
        lifecycle,
        unwindable: entry.unwindable,
        equity,
        pnl,
        totalPnl: parseTokenAmount(entry.config.earlierPnl + pnl),
        totalIsWhole: entry.config.totalIsWhole,
        withdrawable: withdrawableNow(lifecycle, entry.idleBalance, entry.positions),
        position,
        health,
        limits: {
          maxOrderNotional: entry.mandate.limits.maxOrderNotional,
          maxPositionNotional: entry.mandate.limits.maxPositionNotional,
          maxLeverageBps: entry.mandate.limits.maxLeverageBps,
          maxDailyLoss: entry.mandate.limits.loss.maxDailyLoss,
          maxDrawdownBps: entry.mandate.limits.loss.maxDrawdownBps,
          heartbeatLedgers: entry.mandate.limits.heartbeatLedgers,
          expiresAtLedger: entry.mandate.limits.expiresAtLedger,
          unwindBounty: entry.mandate.limits.unwindBounty,
        },
        usage,
        heartbeat: {
          lastLedger: entry.mandate.lastHeartbeatLedger,
          currentLedger: this.currentLedger,
          lapsesAtLedger:
            entry.mandate.lastHeartbeatLedger + entry.mandate.limits.heartbeatLedgers + 1,
          sending: entry.heartbeatSending,
        },
        agentRunning: entry.runner !== null,
        agentStatus: entry.runner !== null ? "running" : entry.agentError ? "errored" : "stopped",
        agentError: entry.agentError,
        lending: this.buildLendingView(entry),
      });
    }

    const feed: FeedView | null = this.latestTick
      ? {
          source: this.latestTick.source,
          ...(this.latestTick.scenario ? { scenario: this.latestTick.scenario } : {}),
          price: this.latestTick.price,
          observedAt: this.latestTick.observedAt,
        }
      : null;

    return {
      network: "testnet",
      runMode: this.runMode,
      now: this.clock.now(),
      clockSpeed: this.clock.speed,
      owner: this.owner,
      strategies,
      feed,
      txs: this.txs,
    };
  }

  private loadExplanationsMap(mandateId: ContractId): Map<string, Explanation> {
    let map = this.explanations.get(mandateId);
    if (!map) {
      map = readMandateExplanations(this.repoRoot, mandateId);
      this.explanations.set(mandateId, map);
    }
    return map;
  }

  private saveExplanation(
    mandateId: ContractId,
    decisionId: string,
    explanation: Explanation,
  ): void {
    const map = this.loadExplanationsMap(mandateId);
    map.set(decisionId, explanation);
    appendMandateExplanation(this.repoRoot, mandateId, decisionId, explanation);
  }

  private attachExplanation<T extends ExplainableDecision>(
    decision: T,
    fallbackMandateId?: ContractId,
  ): T & { readonly explanation: Explanation } {
    const mandateId = decision.mandate
      ? parseContractId(decision.mandate)
      : fallbackMandateId;
    if (mandateId) {
      const map = this.loadExplanationsMap(mandateId);
      const existing = map.get(decision.id);
      if (existing) {
        return { ...decision, explanation: existing };
      }
    }
    return { ...decision, explanation: { text: explainDecision(decision), source: "template" } };
  }

  async explainDecisionNow(
    mandateId: ContractId,
    decisionId: string,
  ): Promise<ExplanationEventData> {
    if (this.ai.kind === "off") {
      throw new AiDisabledError(this.ai.reason);
    }
    const path = defaultDecisionsPath(this.repoRoot, mandateId);
    const decisions = readRecentDecisions(path, 500);
    const target = decisions.find((d) => d.id === decisionId);
    if (!target) {
      throw new DecisionNotFoundError(`Decision ${decisionId} not found for Mandate ${mandateId}`);
    }
    const explanation = await rewriteDecisionExplanation(this.ai.model, target, {
      timeoutMs: this.explanationTimeoutMs,
    });
    this.saveExplanation(mandateId, decisionId, explanation);
    const eventData: ExplanationEventData = { mandateId, decisionId, explanation };
    this.emit({ event: "explanation", data: eventData });
    return eventData;
  }

  /** Newest first. With `acted`, leaves out the many decisions to do nothing. */
  getDecisions(mandateId?: ContractId, limit = 100, acted = false): unknown[] {
    const capped = Math.max(1, Math.min(acted ? MOST_ACTED : 500, limit));
    if (mandateId) {
      const path = defaultDecisionsPath(this.repoRoot, mandateId);
      return readRecentDecisions(path, capped, acted)
        .reverse()
        .map((d) => this.attachExplanation(d, mandateId));
    }
    const all: Array<ExplainableDecision & { readonly explanation: Explanation }> = [];
    for (const id of this.mandates.keys()) {
      const path = defaultDecisionsPath(this.repoRoot, id);
      const rows = readRecentDecisions(path, capped, acted).map((d) => this.attachExplanation(d, id));
      all.push(...rows);
    }
    all.sort((a, b) => b.at - a.at);
    return all.slice(0, capped);
  }

  connectWalletOwner(address: AccountId): { address: AccountId; kind: OwnerSignerKind } {
    this.owner = { address, kind: "wallet" };
    if (this.runMode === "paper") {
      this.ownerUsdcBalance = parseTokenAmount(500_000_000n); // 50 USDC paper balance
    } else {
      void this.refreshLiveState();
    }
    this.emitState();
    return this.owner;
  }

  private savedDemoOwner(): Signer | null {
    const kp = loadKeypairFile(demoOwnerPath(this.repoRoot));
    return kp && keypairSigner(kp);
  }

  /** Whether only this address can still get something out of a Mandate. An unwound Mandate may hold a Loan. */
  private ownsOpenMandate(address: AccountId): boolean {
    return [...this.mandates.values()].some(
      ({ mandate, loan }) => mandate.owner === address && (mandate.lifecycle !== "Unwound" || loan !== null),
    );
  }

  /** Makes a demo wallet and connects it. One that owns an open Mandate is connected again and never replaced. */
  async createDemoOwner(): Promise<{
    owner: { address: AccountId; kind: OwnerSignerKind };
    usdcBalance: TokenAmount;
    txs: TxRecord[];
  }> {
    const last = this.demoOwnerSigner ?? (this.runMode === "live" ? this.savedDemoOwner() : null);
    if (last && this.ownsOpenMandate(last.address)) {
      if (this.owner?.kind === "demo") {
        throw new StrategyConflict("This demo wallet owns an Agent that is still open. Take its money out first.");
      }
      this.demoOwnerSigner = last;
      this.owner = { address: last.address, kind: "demo" };
      await this.refreshLiveState();
      this.emitState();
      return { owner: this.owner, usdcBalance: this.paperBalance(), txs: [] };
    }

    const kp = Keypair.random();
    const signer = keypairSigner(kp);

    if (this.runMode === "paper") {
      this.demoOwnerSigner = signer;
      this.owner = { address: signer.address, kind: "demo" };
      this.ownerUsdcBalance = parseTokenAmount(500_000_000n); // 50 USDC simulated
      this.emitState();
      return {
        owner: this.owner,
        usdcBalance: this.ownerUsdcBalance,
        txs: [],
      };
    }

    const stellar = this.stellar!;
    const usdcSac = parseContractId(this.deployment.token);
    const funded = await fundDemoAccountWithBlend(stellar, signer, usdcSac, {
      targetUsdc: parseTokenAmount(50n * STROOPS),
      collateralXlm: parseTokenAmount(5_000n * STROOPS),
    });

    saveDemoOwner(this.repoRoot, kp);

    this.demoOwnerSigner = signer;
    this.owner = { address: signer.address, kind: "demo" };
    this.ownerUsdcBalance = await stellar.tokenBalance(usdcSac, signer.address);

    const trustTx: TxRecord = {
      at: this.clock.now(),
      label: "demo owner USDC trustline",
      hash: funded.trustlineTx.txHash,
      status: funded.trustlineTx.status,
      ...(funded.trustlineTx.error ? { error: funded.trustlineTx.error } : {}),
      explorerUrl: txExplorerUrl(funded.trustlineTx.txHash),
    };
    const borrowTx: TxRecord = {
      at: this.clock.now(),
      label: `demo owner Blend borrow (${(Number(funded.borrowedUsdc) / 1e7).toFixed(0)} USDC)`,
      hash: funded.borrowTx.txHash,
      status: funded.borrowTx.status,
      ...(funded.borrowTx.error ? { error: funded.borrowTx.error } : {}),
      explorerUrl: txExplorerUrl(funded.borrowTx.txHash),
    };
    this.recordTx(trustTx);
    this.recordTx(borrowTx);
    this.emitState();

    return {
      owner: this.owner,
      usdcBalance: this.ownerUsdcBalance,
      txs: [trustTx, borrowTx],
    };
  }

  private buildLimitsFromForm(form: LimitsForm, currentLedger: number): Limits {
    const expiresAt =
      form.expiresAtLedger !== undefined
        ? form.expiresAtLedger
        : currentLedger + (form.expiresInLedgers ?? 17_280);
    const includeLending = form.includeLending ?? this.runMode === "live";
    const includeRefinancer = form.includeRefinancer ?? (includeLending && this.runMode === "live");
    const venues: Venue[] = [this.venue];
    if (includeLending) {
      venues.push(
        { kind: "lending", pool: BLEND_V2_POOL },
        { kind: "lending", pool: BLEND_V2_1_POOL },
      );
      if (includeRefinancer) {
        venues.push({ kind: "refinancer", receiver: PORTAGE_TESTNET_RECEIVER });
      }
    }
    return {
      venues,
      maxOrderNotional: form.maxOrderNotional,
      maxPositionNotional: form.maxPositionNotional,
      maxLeverageBps: form.maxLeverageBps,
      expiresAtLedger: parseLedgerSeq(expiresAt),
      heartbeatLedgers: form.heartbeatLedgers,
      unwindBounty: form.unwindBounty,
      loss: {
        maxDailyLoss: form.maxDailyLoss,
        maxDrawdownBps: form.maxDrawdownBps,
      },
    };
  }

  /** The Mandate's limits with these changes. Throws when the result is not a valid set of limits. */
  private changedLimits(entry: ManagedMandate, changes: LimitChanges): Limits {
    const { limits } = entry.mandate;
    const { expiresInLedgers, maxDailyLoss, maxDrawdownBps, ...onChain } = changes;
    const next: Limits = {
      ...limits,
      ...onChain,
      ...(expiresInLedgers === undefined
        ? {}
        : { expiresAtLedger: parseLedgerSeq(this.currentLedger + expiresInLedgers) }),
      loss: {
        maxDailyLoss: maxDailyLoss ?? limits.loss.maxDailyLoss,
        maxDrawdownBps: maxDrawdownBps ?? limits.loss.maxDrawdownBps,
      },
    };
    const check = validateLimitsForm({
      ...next,
      ...next.loss,
      ...(expiresInLedgers === undefined ? {} : { expiresAtLedger: undefined, expiresInLedgers }),
    });
    if (!check.valid) throw new LimitsValidationError(`Invalid limits: ${check.errors.join("; ")}`);
    return next;
  }

  /** The contract holds every limit but the loss limits, which only the Agent knows. */
  private onLimitsChanged(entry: ManagedMandate, limits: Limits): void {
    entry.config = { ...entry.config, lossLimits: limits.loss };
    saveMandateConfig(this.repoRoot, entry.config);
    entry.mandate = { ...entry.mandate, limits };
    entry.runner?.setLimits(limits);
    if (entry.client) entry.client = this.mandateClient(entry.config);
  }

  private mandateClient({ mandateId, strategy, lossLimits }: MandateConfigRecord): MandateClient {
    return new MandateClient(this.stellar!, mandateId, {
      perpMetadata: perpMetadataFromDeployment(this.deployment), strategy, loss: lossLimits,
    });
  }

  private async registerLiveMandate(
    mandateId: ContractId,
    strategyKind: StrategyKind,
    lossLimits: LossLimits,
  ): Promise<void> {
    const stellar = this.stellar!;
    const strategy = STRATEGIES[strategyKind].create(this.venue.market).id;
    const config: MandateConfigRecord = {
      mandateId,
      strategyKind,
      strategy,
      runMode: "live",
      lossLimits,
      createdAt: this.clock.now(),
      armedAtEquity: null,
      earlierPnl: parseTokenAmount(0n),
      totalIsWhole: true,
    };
    saveMandateConfig(this.repoRoot, config);

    const client = this.mandateClient(config);
    const [mandate, unwindable] = await Promise.all([client.state(), client.unwindable()]);
    const [idleBalance, positions] = await Promise.all([
      client.idleBalance(mandate.token),
      readZenexPositions(stellar, this.venue, mandateId),
    ]);

    this.mandates.set(mandateId, {
      config,
      mandate,
      idleBalance,
      idleSupplies: [],
      loan: null,
      positions,
      unwindable,
      client,
      heartbeatSending: true,
      runner: null,
      runnerAbort: null,
      runnerPromise: null,
      heartbeatController: null,
      agentError: null,
    });
    await this.refreshLiveState();
  }

  /**
   * Books money the Owner put in or took out, so that it is neither profit nor loss. The entry must still hold the
   * balance from before the transfer.
   */
  private async onCashFlow(entry: ManagedMandate, amount: TokenAmount): Promise<void> {
    const equityBefore = this.equityOf(entry);
    if (entry.config.armedAtEquity !== null) {
      entry.config = {
        ...entry.config,
        armedAtEquity: parseTokenAmount(entry.config.armedAtEquity + amount),
      };
      saveMandateConfig(this.repoRoot, entry.config);
    }

    if (entry.runner) {
      entry.runner.recordCashFlow(equityBefore, amount);
    } else {
      const riskPath = this.riskStatePath(entry.config.mandateId);
      const existing = loadRiskStateFile(riskPath);
      if (existing) {
        saveRiskStateFile(riskPath, adjustRiskStateForCashFlow(existing, equityBefore, amount));
      }
    }

    await this.refreshEntry(entry);
    this.emitState();
  }

  /** The money left the Mandate, but only the difference from what was armed is a loss. The Agent has no work left. */
  private async onUnwound(entry: ManagedMandate, paidOut: TokenAmount): Promise<void> {
    const loanClosed = entry.loan && !(await entry.client?.loan());
    const collateral =
      loanClosed && this.latestTick ? collateralValueUsdc(entry.loan!.collateralAmount, this.latestTick.price) : 0n;
    await this.onCashFlow(entry, parseTokenAmount(-(paidOut + collateral)));
    await this.stopAgent(entry.config.mandateId);
  }

  private async onSetModeConfirmed(mandateId: ContractId, to: Mode): Promise<void> {
    const entry = this.mandates.get(mandateId);
    if (!entry) return;

    await this.refreshEntry(entry);

    if (to === "Normal") {
      const equity = this.equityOf(entry);
      entry.config = {
        ...entry.config,
        earlierPnl: parseTokenAmount(entry.config.earlierPnl + pnlSinceArmed(entry.config, equity)),
        armedAtEquity: equity,
      };
      saveMandateConfig(this.repoRoot, entry.config);

      const now = this.clock.now();
      if (entry.runner) {
        entry.runner.resetRiskState(equity, now);
        // Averages that remember a scripted crash would keep it from buying the climb that follows.
        if (this.runMode === "paper" && entry.positions.length === 0) entry.runner.resetStrategy();
      } else {
        saveRiskStateFile(this.riskStatePath(mandateId), initRiskState(equity, now));
      }
    }

    this.emitState();
  }

  async executeOwnerAction(action: OwnerAction): Promise<OwnerActionResult> {
    if (!this.owner) {
      throw new Error("No owner connected. Click 'Use demo owner' or connect a Stellar wallet first.");
    }

    if (action.kind === "deploy") {
      const check = validateLimitsForm(action.limits);
      if (!check.valid) {
        throw new LimitsValidationError(`Invalid limits: ${check.errors.join("; ")}`);
      }
    }

    if (action.kind === "set-limits") {
      this.changedLimits(this.requireMandate(action.mandateId), action.changes);
    }

    const mandateId = "mandateId" in action ? action.mandateId : undefined;
    if (mandateId === this.demoMandateId && OWNED_BY.has(action.kind)) this.demoMandateId = null;
    if (mandateId && this.requireMandate(mandateId).mandate.owner !== this.owner.address) {
      throw new StrategyConflict("This Mandate belongs to another Owner. Connect that account first.");
    }
    return this.withTicksHeld(mandateId, () =>
      this.runMode === "paper" ? this.executePaperOwnerAction(action) : this.executeLiveOwnerAction(action),
    );
  }

  private async executeLiveOwnerAction(action: OwnerAction): Promise<OwnerActionResult> {
    const stellar = this.stellar!;
    const owner = this.owner!;
    const wasmHash = this.deployment.mandate?.wasmHash;
    if (!wasmHash) {
      throw new Error("deployments/testnet.json is missing mandate.wasmHash");
    }

    const builders: OwnerActionBuilderMap<{ ownerAddress: AccountId }> = {
      deploy: async (a, ctx) => {
        const { sequence } = await stellar.latestLedger();
        this.currentLedger = sequence;
        const limits = this.buildLimitsFromForm(a.limits, sequence);
        const { op, mandateId } = buildDeployMandateOperation({
          owner: ctx.ownerAddress,
          agent: this.agentAddress,
          token: parseContractId(this.deployment.token),
          router: parseContractId(this.deployment.contracts.router),
          limits,
          wasmHash,
        });
        return {
          op,
          label: "deploy Mandate",
          mandateId,
          onConfirmed: async () => {
            await this.registerLiveMandate(mandateId, a.strategyKind, limits.loss);
          },
        };
      },
      deposit: (a) => {
        const entry = this.requireMandate(a.mandateId);
        return {
          op: entry.client!.buildDepositOp(a.amount),
          label: `deposit ${(Number(a.amount) / 1e7).toFixed(2)} USDC`,
          mandateId: a.mandateId,
          onConfirmed: () => this.onCashFlow(entry, a.amount),
        };
      },
      withdraw: async (a) => {
        const entry = this.requireMandate(a.mandateId);
        await this.refreshLiveState();
        const { mandate, idleBalance, positions } = entry;
        const amount = a.amount === "all" ? withdrawableNow(mandate.lifecycle, idleBalance, positions) : a.amount;
        return {
          op: entry.client!.buildWithdrawOp(amount),
          label: `withdraw ${(Number(amount) / 1e7).toFixed(2)} USDC`,
          mandateId: a.mandateId,
          onConfirmed: () => this.onCashFlow(entry, parseTokenAmount(-amount)),
        };
      },
      "set-mode": (a, ctx) => {
        const entry = this.requireMandate(a.mandateId);
        return {
          op: entry.client!.buildSetModeOp(ctx.ownerAddress, a.to),
          label: `owner set_mode(${a.to})`,
          mandateId: a.mandateId,
          onConfirmed: async () => {
            await this.onSetModeConfirmed(a.mandateId, a.to);
          },
        };
      },
      "set-limits": async (a) => {
        const entry = this.requireMandate(a.mandateId);
        this.currentLedger = (await stellar.latestLedger()).sequence;
        const limits = this.changedLimits(entry, a.changes);
        return {
          op: entry.client!.buildSetLimitsOp(limits),
          label: "owner set_limits()",
          mandateId: a.mandateId,
          onConfirmed: async () => {
            this.onLimitsChanged(entry, limits);
            await this.refreshLiveState();
          },
        };
      },
      kill: (a) => {
        const entry = this.requireMandate(a.mandateId);
        return {
          op: entry.client!.buildKillOp(),
          label: "owner kill()",
          mandateId: a.mandateId,
          onConfirmed: async () => {
            await this.refreshLiveState();
          },
        };
      },
      unwind: async (a, ctx) => {
        const entry = this.requireMandate(a.mandateId);
        const { token } = entry.mandate;
        const before = await stellar.tokenBalance(token, ctx.ownerAddress);
        return {
          op: entry.client!.buildUnwindOp(ctx.ownerAddress, await this.signUnwindPrices()),
          label: "owner unwind()",
          mandateId: a.mandateId,
          onConfirmed: async () => {
            const after = await stellar.tokenBalance(token, ctx.ownerAddress);
            await this.onUnwound(entry, parseTokenAmount(after - before));
          },
        };
      },
      "open-loan": (a) => {
        const entry = this.requireMandate(a.mandateId);
        return {
          op: entry.client!.buildOpenLoanOp(
            a.pool,
            TESTNET_XLM_SAC,
            a.collateralAmount,
            a.borrowAmount,
          ),
          label: `open_loan ${(Number(a.collateralAmount) / 1e7).toFixed(0)} XLM / ${(Number(a.borrowAmount) / 1e7).toFixed(2)} USDC`,
          mandateId: a.mandateId,
          onConfirmed: async () => {
            if (this.latestTick) {
              const cashFlow = collateralValueUsdc(a.collateralAmount, this.latestTick.price);
              await this.onCashFlow(entry, cashFlow);
            } else {
              await this.refreshLiveState();
            }
          },
        };
      },
      "close-loan": (a) => {
        const entry = this.requireMandate(a.mandateId);
        const priorLoan = entry.loan;
        return {
          op: entry.client!.buildCloseLoanOp(a.topUp),
          label: `close_loan (top_up ${(Number(a.topUp) / 1e7).toFixed(2)} USDC)`,
          mandateId: a.mandateId,
          onConfirmed: async () => {
            if (priorLoan && this.latestTick) {
              const collatVal = collateralValueUsdc(priorLoan.collateralAmount, this.latestTick.price);
              const netCashFlow = parseTokenAmount(a.topUp - collatVal);
              await this.onCashFlow(entry, netCashFlow);
            } else {
              await this.refreshLiveState();
            }
          },
        };
      },
      "recall-idle": (a, ctx) => {
        const entry = this.requireMandate(a.mandateId);
        return {
          op: entry.client!.buildRecallIdleOp(ctx.ownerAddress, a.pool, a.amount),
          label: `recall_idle (${a.amount === "all" ? "all" : `${(Number(a.amount) / 1e7).toFixed(2)} USDC`})`,
          mandateId: a.mandateId,
          onConfirmed: async () => {
            await this.refreshLiveState();
          },
        };
      },
      "adopt-loan": async (a, ctx) => {
        const entry = this.requireMandate(a.mandateId);
        const adopterRaw = this.deployment.contracts.adopter;
        if (!adopterRaw) {
          throw new Error("deployments/testnet.json is missing contracts.adopter");
        }
        const adopter = parseContractId(adopterRaw);
        const walletLoans = await readWalletLoans(
          stellar,
          ctx.ownerAddress,
          parseContractId(this.deployment.token),
        );
        const walletLoan = walletLoans.find(
          (l) => l.kind === "adoptable" && l.loan.pool === a.fromPool,
        );
        if (walletLoan?.kind !== "adoptable") {
          throw new StrategyConflict(`The Owner wallet has no loan to adopt on ${blendPoolName(a.fromPool)}`);
        }
        if (a.debtLimit < walletLoan.loan.debt) {
          throw new StrategyConflict("The loan's debt has grown past the reviewed repay limit. Refresh the plan.");
        }
        const surplus = parseTokenAmount(a.debtLimit - walletLoan.loan.debt);
        return {
          op: entry.client!.buildAdoptLoanOp(a.fromPool, a.toPool, adopter, a.debtLimit),
          label: `adopt_loan ${blendPoolName(a.fromPool)} -> ${blendPoolName(a.toPool)}`,
          mandateId: a.mandateId,
          onConfirmed: async () => {
            const loan = await readMandateLoanSnapshot(stellar, entry.client!, entry.mandate.token, this.clock.now());
            if (loan && this.latestTick) {
              await this.onCashFlow(entry, computeAdoptCashFlow(loan, surplus, this.latestTick.price));
            } else {
              await this.refreshLiveState();
            }
          },
        };
      },
    };

    return dispatchOwnerAction(
      owner.kind,
      action,
      builders,
      { ownerAddress: owner.address },
      {
        ownerAddress: owner.address,
        demoSigner: this.demoOwnerSigner ?? undefined,
        submitWithSigner: async (signer, op, label, mandateId) => {
          const res = await stellar.submitOperation(signer, op);
          const tx: TxRecord = {
            at: this.clock.now(),
            ...(mandateId ? { mandateId } : {}),
            label,
            hash: res.txHash,
            status: res.status,
            ...(res.error ? { error: res.error } : {}),
            explorerUrl: txExplorerUrl(res.txHash),
          };
          this.recordTx(tx);
          return tx;
        },
        prepareUnsignedXdr: (source, op) => stellar.prepareOperationXdr(source, op),
        registerPending: (pending) => {
          const id = randomUUID();
          this.pendingWalletActions.set(id, pending);
          return id;
        },
      },
    );
  }

  /** While money moves, neither the Agent nor the state poll may see the new balance before it is booked. */
  private async withTicksHeld<T>(mandateId: ContractId | undefined, fn: () => Promise<T>): Promise<T> {
    const runner = mandateId ? this.mandates.get(mandateId)?.runner : null;
    this.ownerActionsRunning += 1;
    try {
      return await (runner ? runner.withTicksHeld(fn) : fn());
    } finally {
      this.ownerActionsRunning -= 1;
    }
  }

  async submitWalletSignedXdr(
    signedXdr: string,
    pendingActionId?: string,
  ): Promise<{ status: "submitted"; tx: TxRecord; mandateId?: ContractId }> {
    if (this.runMode !== "live" || !this.stellar) {
      throw new Error("Wallet XDR submission is only available in live mode");
    }
    const pending = pendingActionId ? this.pendingWalletActions.get(pendingActionId) : undefined;
    if (pendingActionId) {
      this.pendingWalletActions.delete(pendingActionId);
    }

    return this.withTicksHeld(pending?.mandateId, () => this.landWalletTx(signedXdr, pending));
  }

  private async landWalletTx(
    signedXdr: string,
    pending: PendingOwnerSubmission | undefined,
  ): Promise<{ status: "submitted"; tx: TxRecord; mandateId?: ContractId }> {
    const stellar = this.stellar!;
    assertTestnet(stellar.networkPassphrase);
    const res = await stellar.submitSignedXdr(signedXdr);
    const tx: TxRecord = {
      at: this.clock.now(),
      ...(pending?.mandateId ? { mandateId: pending.mandateId } : {}),
      label: pending?.label ?? "owner wallet tx",
      hash: res.txHash,
      status: res.status,
      ...(res.error ? { error: res.error } : {}),
      explorerUrl: txExplorerUrl(res.txHash),
    };
    this.recordTx(tx);

    if (tx.status === "SUCCESS") {
      await pending?.onConfirmed?.(tx);
    }
    await this.refreshLiveState();
    return {
      status: "submitted",
      tx,
      ...(pending?.mandateId ? { mandateId: pending.mandateId } : {}),
    };
  }

  private async executePaperOwnerAction(action: OwnerAction): Promise<OwnerActionResult> {
    const owner = this.owner!;
    switch (action.kind) {
      case "deploy": {
        const salt = new Uint8Array(randomBytes(32));
        const mandateId = deriveContractId(owner.address, salt, Networks.TESTNET);
        const limits = this.buildLimitsFromForm(action.limits, this.currentLedger);
        const config: MandateConfigRecord = {
          mandateId,
          strategyKind: action.strategyKind,
          strategy: STRATEGIES[action.strategyKind].create(this.venue.market).id,
          runMode: "paper",
          lossLimits: limits.loss,
          createdAt: this.clock.now(),
          armedAtEquity: null,
          earlierPnl: parseTokenAmount(0n),
          totalIsWhole: true,
        };
        saveMandateConfig(this.repoRoot, config);

        const simAdapter = new SimulatedVenueAdapter({
          venue: this.venue,
          initialBalance: parseTokenAmount(0n),
          initialMode: "Stopped",
          initialLifecycle: "Active",
          currentLedger: () => this.currentLedger,
        });
        const mandate: Mandate = {
          id: mandateId,
          owner: owner.address,
          agent: this.agentAddress,
          token: parseContractId(this.deployment.token),
          router: parseContractId(this.deployment.contracts.router),
          strategy: config.strategy,
          limits,
          mode: "Stopped",
          lifecycle: "Active",
          lastHeartbeatLedger: parseLedgerSeq(this.currentLedger),
        };
        this.mandates.set(mandateId, {
          config,
          mandate,
          idleBalance: parseTokenAmount(0n),
          idleSupplies: [],
          loan: null,
          positions: [],
          unwindable: null,
          simAdapter,
          heartbeatSending: true,
          runner: null,
          runnerAbort: null,
          runnerPromise: null,
          heartbeatController: null,
          agentError: null,
        });
        const tx = this.recordPaperTx(mandateId, "deploy Mandate");
        this.emitState();
        return { status: "submitted", tx, mandateId };
      }
      case "deposit": {
        const entry = this.requireMandate(action.mandateId);
        if (action.amount > this.paperBalance()) {
          throw new Error("Insufficient paper owner USDC balance");
        }
        entry.simAdapter!.deposit(action.amount);
        this.payPaperOwner(-action.amount);
        const tx = this.recordPaperTx(action.mandateId, `deposit ${(Number(action.amount) / 1e7).toFixed(2)} USDC`);
        await this.onCashFlow(entry, action.amount);
        return { status: "submitted", tx, mandateId: action.mandateId };
      }
      case "withdraw": {
        const entry = this.requireMandate(action.mandateId);
        const { mandate, idleBalance, positions } = entry;
        const amount =
          action.amount === "all" ? withdrawableNow(mandate.lifecycle, idleBalance, positions) : action.amount;
        entry.simAdapter!.withdraw(amount);
        this.payPaperOwner(amount);
        const tx = this.recordPaperTx(action.mandateId, `withdraw ${(Number(amount) / 1e7).toFixed(2)} USDC`);
        await this.onCashFlow(entry, parseTokenAmount(-amount));
        return { status: "submitted", tx, mandateId: action.mandateId };
      }
      case "set-mode": {
        this.requireMandate(action.mandateId).simAdapter!.setOwnerMode(action.to);
        const tx = this.recordPaperTx(action.mandateId, `owner set_mode(${action.to})`);
        await this.onSetModeConfirmed(action.mandateId, action.to);
        return { status: "submitted", tx, mandateId: action.mandateId };
      }
      case "set-limits": {
        const entry = this.requireMandate(action.mandateId);
        const limits = this.changedLimits(entry, action.changes);
        entry.simAdapter!.acceptLimits(limits);
        this.onLimitsChanged(entry, limits);
        this.syncPaper(entry, entry.simAdapter!);
        const tx = this.recordPaperTx(action.mandateId, "owner set_limits()");
        this.emitState();
        return { status: "submitted", tx, mandateId: action.mandateId };
      }
      case "kill": {
        const entry = this.requireMandate(action.mandateId);
        entry.simAdapter!.kill();
        const tx = this.recordPaperTx(action.mandateId, "owner kill()");
        this.syncPaper(entry, entry.simAdapter!);
        this.emitState();
        return { status: "submitted", tx, mandateId: action.mandateId };
      }
      case "unwind": {
        const entry = this.requireMandate(action.mandateId);
        const { returnedToOwner, bountyPaid } = await this.unwindPaper(entry);
        const paidOut = parseTokenAmount(returnedToOwner + bountyPaid);
        this.payPaperOwner(paidOut);
        const tx = this.recordPaperTx(action.mandateId, "owner unwind()");
        await this.onUnwound(entry, paidOut);
        return { status: "submitted", tx, mandateId: action.mandateId };
      }
      case "open-loan":
      case "close-loan":
      case "recall-idle":
      case "adopt-loan":
        throw new Error(
          `Lending action '${action.kind}' is only available in live mode with Blend testnet venues`,
        );
    }
  }

  private paperBalance(): TokenAmount {
    return this.ownerUsdcBalance ?? parseTokenAmount(0n);
  }

  private payPaperOwner(amount: bigint): void {
    this.ownerUsdcBalance = parseTokenAmount(this.paperBalance() + amount);
  }

  private recordPaperTx(mandateId: ContractId, label: string, error?: string): TxRecord {
    const tx: TxRecord = {
      at: this.clock.now(),
      mandateId,
      label: `[paper] ${label}`,
      hash: syntheticPaperHash(`${label}:${mandateId}`),
      status: error ? "FAILED" : "SUCCESS",
      ...(error ? { error } : {}),
      explorerUrl: null,
    };
    this.recordTx(tx);
    return tx;
  }

  private async unwindPaper(
    entry: ManagedMandate,
  ): Promise<{ reason: UnwindReason; returnedToOwner: TokenAmount; bountyPaid: TokenAmount }> {
    const reason = entry.unwindable;
    if (!reason) throw contractError(11);
    const payout = entry.simAdapter!.unwind(await this.currentTick(), entry.mandate.limits.unwindBounty);
    return { reason, ...payout };
  }

  async getAdoptPlan(mandateId: ContractId): Promise<AdoptPlanResponseView> {
    if (this.runMode !== "live" || !this.stellar) {
      throw new Error("Adopt plan is only available in live mode on Stellar Testnet");
    }
    if (!this.owner) {
      throw new Error("Connect an owner or create a demo owner first");
    }
    const entry = this.requireMandate(mandateId);
    const stellar = this.stellar;
    const usdc = parseContractId(this.deployment.token);
    const adopter = this.deployment.contracts.adopter
      ? parseContractId(this.deployment.contracts.adopter)
      : null;
    const { closeTime } = await stellar.latestLedger();
    const walletLoans = await readWalletLoans(stellar, this.owner.address, usdc, {
      observedAt: closeTime,
    });
    if (walletLoans.length === 0) {
      return {
        mandateId,
        owner: this.owner.address,
        adopter,
        loans: [],
      };
    }

    const tick = await this.currentTick();
    const entries: AdoptPlanEntryView[] = [];
    for (const item of walletLoans) {
      if (item.kind === "unsupported") {
        entries.push({
          kind: "unsupported",
          pool: item.pool,
          poolName: blendPoolName(item.pool),
          reason: item.reason,
        });
        continue;
      }

      const fromPool = item.loan.pool;
      const toPool = fromPool === BLEND_V2_POOL ? BLEND_V2_1_POOL : BLEND_V2_POOL;
      const [srcDebtRes, dstDebtRes, dstCollatRes, dstPoolUsdcBal, blendPx] = await Promise.all([
        readBlendReserve(stellar, fromPool, usdc),
        readBlendReserve(stellar, toPool, usdc),
        readBlendReserve(stellar, toPool, item.loan.collateral),
        stellar.tokenBalance(usdc, toPool),
        readBlendOraclePrice18(stellar, BLEND_TESTNET_ORACLE, item.loan.collateral),
      ]);
      const destAvailableUsdc = blendAvailableLiquidity(dstDebtRes, dstPoolUsdcBal);
      const plan = buildAdoptPlan({
        loan: item.loan,
        toPool,
        sourceDebtReserve: srcDebtRes,
        destDebtReserve: dstDebtRes,
        destCollateralReserve: dstCollatRes,
        destAvailableUsdc,
        feedPrice18: tick.price,
        blendOraclePrice18: blendPx,
      });

      const toPoolAllowed = entry.mandate.limits.venues.some(
        (v) => v.kind === "lending" && v.pool === toPool,
      );
      let canExecute = plan.canExecute;
      let reason = plan.reason;
      if (!adopter) {
        canExecute = false;
        reason = "Adopter contract is not configured in deployments/testnet.json";
      } else if (entry.mandate.lifecycle !== "Active") {
        canExecute = false;
        reason = `Mandate must be Active (currently ${entry.mandate.lifecycle})`;
      } else if (entry.loan !== null) {
        canExecute = false;
        reason = "Mandate already has an active Blend loan";
      } else if (!toPoolAllowed) {
        canExecute = false;
        reason = `Mandate limits do not allow destination pool ${blendPoolName(toPool)}`;
      }

      entries.push({
        kind: "adoptable",
        fromPool: plan.fromPool,
        fromPoolName: blendPoolName(plan.fromPool),
        toPool: plan.toPool,
        toPoolName: blendPoolName(plan.toPool),
        receiver: adopter,
        collateralAsset: plan.collateralAsset,
        collateralAmount: plan.collateralAmount,
        debtAmount: plan.debtAmount,
        debtLimit: plan.debtLimit,
        destAvailableUsdc: plan.destAvailableUsdc,
        hasLiquidity: plan.hasLiquidity,
        sourceBorrowAprPct: apr7ToPercent(plan.sourceBorrowApr7),
        destBorrowAprPct: apr7ToPercent(plan.destBorrowApr7),
        aprDeltaBps: plan.aprDeltaBps,
        destinationCostsMore: plan.destinationCostsMore,
        healthFeed: plan.healthFeed,
        healthBlend: plan.healthBlend,
        canExecute,
        ...(reason ? { reason } : {}),
      });
    }

    return {
      mandateId,
      owner: this.owner.address,
      adopter,
      loans: entries,
    };
  }

  async getRefinancePlan(
    mandateId: ContractId,
    toPoolArg?: ContractId,
  ): Promise<RefinancePlanView> {
    if (this.runMode !== "live" || !this.stellar) {
      throw new Error("Refinance plan is only available in live mode on Stellar Testnet");
    }
    const entry = this.requireMandate(mandateId);
    const stellar = this.stellar;
    const usdc = parseContractId(this.deployment.token);
    const { closeTime } = await stellar.latestLedger();
    const loan = await readMandateLoanSnapshot(stellar, entry.client!, usdc, closeTime);
    if (!loan) {
      throw new Error(`Mandate ${mandateId} has no active Blend loan to refinance`);
    }

    const fromPool = loan.pool;
    const toPool = toPoolArg ?? (fromPool === BLEND_V2_POOL ? BLEND_V2_1_POOL : BLEND_V2_POOL);
    const refinancerVenue = entry.mandate.limits.venues.find(
      (v): v is Extract<Venue, { kind: "refinancer" }> => v.kind === "refinancer",
    );
    const receiver = refinancerVenue?.receiver ?? PORTAGE_TESTNET_RECEIVER;

    const [srcDebtRes, dstDebtRes, dstCollatRes, blendXlmPx, tick] = await Promise.all([
      readBlendReserve(stellar, fromPool, usdc),
      readBlendReserve(stellar, toPool, usdc),
      readBlendReserve(stellar, toPool, loan.collateral),
      readBlendOraclePrice18(stellar, BLEND_TESTNET_ORACLE, loan.collateral),
      this.currentTick(),
    ]);

    const plan = buildRefinancePlan({
      fromPool,
      toPool,
      receiver,
      loan,
      sourceDebtReserve: srcDebtRes,
      destDebtReserve: dstDebtRes,
      destCollateralReserve: dstCollatRes,
      feedPrice18: tick.price,
      blendOraclePrice18: blendXlmPx,
    });

    const toPoolAllowed = entry.mandate.limits.venues.some(
      (v) => v.kind === "lending" && v.pool === toPool,
    );
    const receiverAllowed = Boolean(refinancerVenue);
    let canExecute = true;
    let reason: string | undefined;
    if (!plan.supportedRoute) {
      canExecute = false;
      reason = "Portage receiver supports Blend TestnetV2 -> TestnetV2.1 only";
    } else if (!toPoolAllowed || !receiverAllowed) {
      canExecute = false;
      reason = "Mandate limits do not allow destination pool and Portage refinancer";
    } else if (entry.mandate.lifecycle !== "Active" || entry.mandate.mode !== "Normal") {
      canExecute = false;
      reason = `Mandate must be Active and Normal (currently ${entry.mandate.lifecycle}/${entry.mandate.mode})`;
    }

    return {
      mandateId,
      fromPool: plan.fromPool,
      fromPoolName: blendPoolName(plan.fromPool),
      toPool: plan.toPool,
      toPoolName: blendPoolName(plan.toPool),
      receiver: plan.receiver,
      supportedRoute: plan.supportedRoute,
      collateralAsset: plan.collateralAsset,
      collateralAmount: plan.collateralAmount,
      debtAmount: plan.debtAmount,
      sourceBorrowAprPct: apr7ToPercent(plan.sourceBorrowApr7),
      destBorrowAprPct: apr7ToPercent(plan.destBorrowApr7),
      aprDeltaBps: plan.aprDeltaBps,
      destinationCostsMore: plan.destinationCostsMore,
      healthFeed: plan.healthFeed,
      healthBlend: plan.healthBlend,
      canExecute,
      ...(reason ? { reason } : {}),
    };
  }

  async refinanceLoan(
    mandateId: ContractId,
    toPoolArg?: ContractId,
    receiverArg?: ContractId,
  ): Promise<{ tx: TxRecord; state: ConsoleState }> {
    if (this.runMode !== "live" || !this.stellar || !this.agentSigner) {
      throw new Error("Refinance execution is only available in live mode");
    }
    const entry = this.requireMandate(mandateId);
    const toPool = toPoolArg ?? BLEND_V2_1_POOL;
    const receiver = receiverArg ?? PORTAGE_TESTNET_RECEIVER;
    const res = await entry.client!.refinance(this.agentSigner, toPool, receiver);
    const tx: TxRecord = {
      at: this.clock.now(),
      mandateId,
      label: `refinance -> ${blendPoolName(toPool)}`,
      hash: res.txHash,
      status: res.status,
      ...(res.error ? { error: res.error } : {}),
      explorerUrl: txExplorerUrl(res.txHash),
    };
    this.recordTx(tx);
    await this.refreshLiveState();
    if (res.status !== "SUCCESS") {
      throw new Error(`Refinance failed: ${res.error ?? res.txHash}`);
    }
    return { tx, state: this.getState() };
  }

  private requireMandate(mandateId: ContractId): ManagedMandate {
    const entry = this.mandates.get(mandateId);
    if (!entry) {
      throw new Error(`Unknown Mandate: ${mandateId}`);
    }
    return entry;
  }

  async setStrategy(mandateId: ContractId, strategyKind: StrategyKind): Promise<void> {
    const entry = this.requireMandate(mandateId);
    if (entry.runner) throw new StrategyConflict("Stop the agent before changing strategy");
    const positions = entry.simAdapter
      ? await entry.simAdapter.positions(mandateId)
      : await readZenexPositions(this.stellar!, this.venue, mandateId);
    if (entry.runner || positions.length) {
      throw new StrategyConflict("Changing strategy requires a stopped agent and no open positions");
    }
    const strategy = STRATEGIES[strategyKind].create(this.venue.market).id;
    if (mandateId === this.demoMandateId) this.demoMandateId = null;
    const config = { ...entry.config, strategy, strategyKind };
    saveMandateConfig(this.repoRoot, config);
    entry.config = config;
    entry.mandate = { ...entry.mandate, strategy };
    entry.positions = positions;
    if (entry.client) {
      entry.client = this.mandateClient(config);
    }
    this.emitState();
  }

  async startAgent(mandateId: ContractId): Promise<void> {
    const entry = this.requireMandate(mandateId);
    if (entry.runner) return;

    const decisionsPath = defaultDecisionsPath(this.repoRoot, mandateId);
    const heartbeatsPath = defaultHeartbeatsPath(decisionsPath);
    const decisionSink = new JsonlDecisionSink(decisionsPath);

    let heartbeatController: HeartbeatController | undefined;
    let heartbeatSink: JsonlHeartbeatSink | undefined;

    if (this.runMode === "live") {
      if (!this.stellar || !this.agentSigner || !this.reportSignerSeed || !entry.client) {
        throw new Error("Live agent runner is missing Stellar client, agent signer, or report signer");
      }
      heartbeatSink = new JsonlHeartbeatSink(heartbeatsPath);
      heartbeatController = new LiveHeartbeatController({
        stellar: this.stellar,
        mandateClient: entry.client,
        agentSigner: this.agentSigner,
        heartbeatLedgers: entry.mandate.limits.heartbeatLedgers,
        initialLastHeartbeatLedger: entry.mandate.lastHeartbeatLedger,
        sink: heartbeatSink,
        onHeartbeat: (hb) => this.handleHeartbeatRecord(hb),
      });
      heartbeatController.setSending(entry.heartbeatSending);
    }

    const abortController = new AbortController();
    const runner = new Runner({
      runMode: this.runMode,
      mandate: entry.mandate,
      venue: this.venue,
      strategy: STRATEGIES[entry.config.strategyKind].create(this.venue.market),
      priceSource: this.priceSource,
      clock: this.clock,
      venueAdapter: entry.simAdapter,
      heartbeatController,
      decisionSink,
      heartbeatSink,
      riskStatePath: this.riskStatePath(mandateId),
      continueOnTransientError: true,
      stellar: this.stellar ?? undefined,
      mandateClient: entry.client,
      agentSigner: this.agentSigner ?? undefined,
      reportSignerSeed: this.reportSignerSeed ?? undefined,
      signal: abortController.signal,
      onDecision: (d) => this.handleDecision(entry, d),
      onHeartbeat: (hb) => this.handleHeartbeatRecord(hb),
      onSignedReport: (rec) => {
        this.latestReport = rec;
      },
      onError: (err) => {
        console.error(
          `[agent] runner(${mandateId}) error: ${errorMessage(err)}`,
        );
      },
    });

    entry.agentError = null;
    entry.runner = runner;
    entry.runnerAbort = abortController;
    entry.heartbeatController = runner.getHeartbeatController();
    entry.heartbeatController.setSending(entry.heartbeatSending);

    entry.runnerPromise = runner
      .run()
      .catch((err) => {
        const message = errorMessage(err);
        entry.agentError = message;
        console.error(`[agent] runner(${mandateId}) exited with error: ${message}`);
      })
      .finally(() => {
        entry.runner = null;
        entry.runnerAbort = null;
        entry.runnerPromise = null;
        entry.heartbeatController = null;
        this.emitState();
      });

    this.emitState();
  }

  async stopAgent(mandateId: ContractId): Promise<void> {
    const entry = this.requireMandate(mandateId);
    entry.agentError = null;
    if (!entry.runnerAbort) {
      this.emitState();
      return;
    }
    entry.runnerAbort.abort();
    await entry.runnerPromise;
    this.emitState();
  }

  setHeartbeatSending(sending: boolean, mandateId?: ContractId): void {
    const targets = mandateId
      ? [this.requireMandate(mandateId)]
      : [...this.mandates.values()];
    for (const entry of targets) {
      entry.heartbeatSending = sending;
      entry.heartbeatController?.setSending(sending);
    }
    this.emitState();
  }

  /** The practice market opens with a climb, so a new agent soon trades. A short bet of another agent would lose on it. */
  setScenario(name: string | null): FeedView | null {
    if (name === PRACTICE_MARKET && this.priceSource.activeScenario() === PRACTICE_MARKET && this.anyoneShort()) {
      return this.getState().feed;
    }
    // Past its 30 s lock, the Strategy sells out of a steady fall before the loss limit trips.
    this.priceSource.setScenario(name === "crash" ? "flash-crash" : name);
    this.emitState();
    return this.getState().feed;
  }

  /**
   * Replaces the last demo Mandate with a new one, and starts the practice market. Mandates the Owner set up stay, and so
   * does a demo Mandate the Owner has changed.
   */
  async startDemo(): Promise<ContractId> {
    if (this.runMode !== "paper") throw new StrategyConflict("The demo only runs in paper mode");
    this.demoStarting ??= this.replaceDemo().finally(() => {
      this.demoStarting = null;
    });
    return this.demoStarting;
  }

  private async replaceDemo(): Promise<ContractId> {
    if (this.demoMandateId) {
      const last = this.demoMandateId;
      await this.stopAgent(last);
      this.mandates.delete(last);
      this.txs.splice(0, this.txs.length, ...this.txs.filter((tx) => tx.mandateId !== last));
      this.demoMandateId = null;
    }

    if (this.mandates.size === 0) await this.createDemoOwner();
    else this.payPaperOwner(DEMO_DEPOSIT);
    const deployed = await this.executeOwnerAction({ kind: "deploy", strategyKind: "trend", limits: DEMO_LIMITS });
    const mandateId = deployed.mandateId!;
    await this.executeOwnerAction({ kind: "deposit", mandateId, amount: DEMO_DEPOSIT });
    await this.executeOwnerAction({ kind: "set-mode", mandateId, to: "Normal" });
    this.demoMandateId = mandateId;

    // The agent subscribes first, so its averages start from the price before the climb.
    await this.startAgent(mandateId);
    this.setScenario(PRACTICE_MARKET);
    return mandateId;
  }

  private anyoneShort(): boolean {
    return this.getState().strategies.some(({ position }) => position?.side === "short");
  }

  private handleDecision(entry: ManagedMandate, decision: Decision): void {
    if (entry.simAdapter) {
      this.syncPaper(entry, entry.simAdapter);
    } else if (decision.outcome.kind === "submitted") {
      this.recordTx({
        at: decision.at,
        mandateId: decision.mandate,
        label: formatIntentLabel(decision.intent),
        hash: decision.outcome.txHash,
        status: decision.outcome.status,
        ...(decision.outcome.error ? { error: decision.outcome.error } : {}),
        explorerUrl: txExplorerUrl(decision.outcome.txHash),
      });
      void this.refreshLiveState();
    }
    const withExplanation = this.attachExplanation(decision);
    this.emit({ event: "decision", data: withExplanation });
    this.emitState();
    // Never await AI in the runner path; enqueue non-hold decisions in the background.
    if (this.explanationQueue && decision.intent.kind !== "hold") {
      this.explanationQueue.enqueue(decision);
    }
  }

  /** Heartbeats have a log of their own. Among the transactions, they would push out what the Owner did within the hour. */
  private handleHeartbeatRecord(hb: HeartbeatRecord): void {
    const entry = this.mandates.get(hb.mandate);
    if (entry && hb.status === "SUCCESS" && hb.ledger !== undefined) {
      entry.mandate = {
        ...entry.mandate,
        lastHeartbeatLedger: hb.ledger,
      };
    }
    this.emitState();
  }

  async forceOpen(
    mandateId: ContractId,
    order: ForceOpenOrder = {},
  ): Promise<{ tx: TxRecord; contractErrorCode: number | null }> {
    const entry = this.requireMandate(mandateId);
    const tick = await this.currentTick();
    const { notional, margin } = sizeForceOpen(order, entry.mandate.limits);

    const intent: Extract<Intent, { kind: "open" }> = {
      kind: "open", market: this.venue.market, side: "long", notional, margin,
    };
    const observation: Observation = {
      spot: null,
      perp: null,
      tick,
      positions: entry.positions,
      equity: this.equityOf(entry),
      mode: entry.mandate.mode,
      loan: entry.loan,
    };

    if (this.runMode === "paper") {
      const adapter = entry.simAdapter!;
      let refusal: SimulationError | null = null;
      let outcome: Outcome = { kind: "skipped" };
      try {
        outcome = await adapter.execute(entry.mandate, intent, tick);
      } catch (err) {
        if (!(err instanceof SimulationError)) throw err;
        refusal = err;
      }
      this.syncPaper(entry, adapter);
      const tx = this.recordPaperTx(mandateId, "force_open (unchecked)", refusal?.message);
      const verdict: Verdict = refusal ? { kind: "blocked", by: "chain", reason: refusal.message } : { kind: "allowed" };
      this.logForcedOpen(entry, observation, intent, verdict, outcome);
      this.emitState();
      return { tx, contractErrorCode: refusal?.contractErrorCode ?? null };
    }

    const { signedHex } = await this.signReport(tick);
    const res = await entry.client!.openUnchecked(this.agentSigner!, {
      market: this.venue.market,
      side: "long",
      notional,
      margin,
      priceBound: computePriceBound("open", "long", tick),
      signedPrice: Buffer.from(signedHex, "hex"),
    });

    const tx: TxRecord = {
      at: this.clock.now(),
      mandateId,
      label: "force_open (unchecked)",
      hash: res.txHash,
      status: res.status,
      ...(res.error ? { error: res.error } : {}),
      explorerUrl: txExplorerUrl(res.txHash),
    };
    this.recordTx(tx);
    this.logForcedOpen(entry, observation, intent, { kind: "allowed" }, toSubmittedOutcome(this.venue.market, res));
    await this.refreshLiveState();
    return { tx, contractErrorCode: res.contractErrorCode ?? null };
  }

  /** Puts a trade that skipped the Agent's checks in its decision log, next to the ones it chose. */
  private logForcedOpen(
    entry: ManagedMandate,
    observation: Observation,
    intent: Intent,
    verdict: Verdict,
    outcome: Outcome,
  ): void {
    const { mandateId, strategy } = entry.config;
    const at = this.clock.now();
    const decision: Decision = {
      id: `d-force-${at}-${randomBytes(3).toString("hex")}`,
      at,
      mandate: mandateId,
      strategy,
      runMode: this.runMode,
      observation,
      intent,
      rationale: "sent past the Agent's own checks on request",
      verdict,
      outcome,
    };
    new JsonlDecisionSink(defaultDecisionsPath(this.repoRoot, mandateId)).append(decision);
    this.emit({ event: "decision", data: this.attachExplanation(decision) });
    this.explanationQueue?.enqueue(decision);
  }

  async getLatestSignedReport(): Promise<SignedReportRecord | null> {
    if (this.runMode !== "live" || !this.stellar || !this.reportSignerSeed) {
      return null;
    }
    const { closeTime } = await this.stellar.latestLedger();
    if (
      this.latestReport &&
      closeTime - this.latestReport.observedAt <= 30 &&
      this.latestReport.observedAt <= closeTime + 10
    ) {
      return this.latestReport;
    }
    return this.signReport(await this.currentTick());
  }

  private async signReport(tick: PriceTick): Promise<SignedReportRecord> {
    const { signed, closeTime } = await this.stellar!.buildSignedPriceReport(tick, this.reportSignerSeed!);
    this.latestReport = {
      market: this.venue.market,
      signedHex: Buffer.from(signed).toString("hex"),
      observedAt: closeTime,
      savedAt: this.clock.now(),
    };
    return this.latestReport;
  }

  /** Freshly signed, because an Owner's wallet may take most of a minute to answer. */
  private async signUnwindPrices(): Promise<ReadonlyMap<ContractId, Uint8Array>> {
    const { market, signedHex } = await this.signReport(await this.currentTick());
    return new Map([[market, Buffer.from(signedHex, "hex")]]);
  }

  async unwindAsStranger(mandateId: ContractId): Promise<StrangerUnwind> {
    return this.withTicksHeld(mandateId, () => this.unwindBy(createEphemeralSigner(), mandateId));
  }

  private async unwindBy(stranger: Signer, mandateId: ContractId): Promise<StrangerUnwind> {
    const entry = this.requireMandate(mandateId);

    if (this.runMode === "paper") {
      const ownerBalanceBefore = this.paperBalance();
      const { reason, returnedToOwner, bountyPaid } = await this.unwindPaper(entry);
      this.payPaperOwner(returnedToOwner);
      const tx = this.recordPaperTx(mandateId, "unwind (stranger)");
      await this.onUnwound(entry, parseTokenAmount(returnedToOwner + bountyPaid));
      return {
        tx,
        reason,
        stranger: stranger.address,
        ownerBalanceBefore,
        ownerBalanceAfter: this.paperBalance(),
        returnedToOwner,
        bountyPaid,
      };
    }

    const stellar = this.stellar!;
    const client = entry.client!;
    const [mandate, reason] = await Promise.all([client.state(), client.unwindable()]);
    if (!reason) {
      throw new Error(
        `Mandate ${mandateId} is not unwindable yet (lifecycle=${mandate.lifecycle})`,
      );
    }

    await fundFriendbot(stranger.address);
    const trustRes = await stellar.ensureTrustline(stranger, TESTNET_USDC_ASSET);
    if (trustRes.status !== "SUCCESS") {
      throw new Error(
        `Stranger USDC trustline failed: ${trustRes.error ?? trustRes.txHash}`,
      );
    }
    this.recordTx({
      at: this.clock.now(),
      mandateId,
      label: "stranger USDC trustline",
      hash: trustRes.txHash,
      status: trustRes.status,
      explorerUrl: txExplorerUrl(trustRes.txHash),
    });

    const [ownerBefore, strangerBefore] = await Promise.all([
      stellar.tokenBalance(mandate.token, mandate.owner),
      stellar.tokenBalance(mandate.token, stranger.address),
    ]);

    const unwindRes = await client.unwind(stranger, await this.signUnwindPrices());
    const tx: TxRecord = {
      at: this.clock.now(),
      mandateId,
      label: "unwind (stranger)",
      hash: unwindRes.txHash,
      status: unwindRes.status,
      ...(unwindRes.error ? { error: unwindRes.error } : {}),
      explorerUrl: txExplorerUrl(unwindRes.txHash),
    };
    this.recordTx(tx);

    if (unwindRes.status !== "SUCCESS") {
      throw new Error(`Stranger unwind failed: ${unwindRes.error ?? unwindRes.txHash}`);
    }

    const [ownerAfter, strangerAfter] = await Promise.all([
      stellar.tokenBalance(mandate.token, mandate.owner),
      stellar.tokenBalance(mandate.token, stranger.address),
    ]);
    const bountyPaid = parseTokenAmount(strangerAfter - strangerBefore);
    const returnedToOwner = parseTokenAmount(
      typeof unwindRes.returnValue === "bigint"
        ? unwindRes.returnValue
        : ownerAfter - ownerBefore,
    );

    await this.onUnwound(entry, parseTokenAmount(returnedToOwner + bountyPaid));
    return {
      tx,
      reason,
      stranger: stranger.address,
      ownerBalanceBefore: ownerBefore,
      ownerBalanceAfter: ownerAfter,
      returnedToOwner,
      bountyPaid,
    };
  }
}

/** An order with no leverage of its own keeps the default order's 3 USDC per 10, and never posts less than 3. */
function sizeForceOpen(order: ForceOpenOrder, limits: Limits): { notional: TokenAmount; margin: TokenAmount } {
  const maxOrder = limits.maxOrderNotional;
  const notional = order.notional ?? (DEFAULT_FORCE_NOTIONAL <= maxOrder ? DEFAULT_FORCE_NOTIONAL : maxOrder);
  let margin = (notional * DEFAULT_FORCE_MARGIN) / DEFAULT_FORCE_NOTIONAL;
  if (order.leverageBps !== undefined) {
    const leverage = BigInt(order.leverageBps);
    margin = (notional * 10_000n + leverage - 1n) / leverage;
  } else if (margin < DEFAULT_FORCE_MARGIN) {
    margin = DEFAULT_FORCE_MARGIN;
  }
  return { notional: parseTokenAmount(notional), margin: parseTokenAmount(margin) };
}

export function computeAdoptCashFlow(
  adoptedLoan: Pick<LoanSnapshot, "collateralAmount" | "debt">,
  surplusUsdc: TokenAmount,
  price18: Price18,
): TokenAmount {
  return parseTokenAmount(loanNetValueUsdc(adoptedLoan, price18) + surplusUsdc);
}

export function defaultLimitsForm(): LimitsForm {
  return {
    maxOrderNotional: parseTokenAmount(100_000_000n), // 10 USDC
    maxPositionNotional: parseTokenAmount(200_000_000n), // 20 USDC
    maxLeverageBps: parseBps(50_000), // 5x
    expiresInLedgers: 17_280, // ~1 day
    heartbeatLedgers: 12, // ~1 min
    unwindBounty: parseTokenAmount(1_000_000n), // 0.1 USDC
    // 0.50 USDC / 2.5% trips during the 30s notional_lock under the -15%/60s linear crash
    // before trend-follower exits on EMA reversal at unlock.
    maxDailyLoss: parseTokenAmount(5_000_000n), // 0.5 USDC
    maxDrawdownBps: parseBps(250), // 2.5%
  };
}

export { DEFAULT_LOSS_LIMITS, parseStrategyId };
