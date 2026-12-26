import { Clock } from "./clock.js";
import { MARKET_CONTEXT_SOURCES } from "./market-context.js";
import { readMandateIdleSupplies, readMandateLoanSnapshot } from "./blend.js";
import { evaluateIdlePolicy, recallForReduce } from "./lending.js";
import {
  RUN_MODES,
  type Decision,
  type FeedId,
  type IdleSupply,
  type Intent,
  type LedgerSeq,
  type LoanSnapshot,
  type Limits,
  type Mandate,
  type MarketContextSource,
  type MarketContext,
  type Observation,
  type Outcome,
  type PriceSource,
  type PriceSourceKind,
  type PositionView,
  type PriceTick,
  type RunMode,
  type RunModeSpec,
  type Strategy,
  type TokenAmount,
  type UnixSeconds,
  type Venue,
  type VenueAdapter,
  type Verdict,
} from "./domain.js";
import { InMemoryDecisionSink, type DecisionSink } from "./decision-log.js";
import {
  createHeartbeatController,
  type HeartbeatController,
  type HeartbeatRecord,
  type HeartbeatSink,
} from "./heartbeat.js";
import type { MandateClient } from "./mandate.js";
import {
  createPriceSource,
  type CreatePriceSourceOptions,
  type ReplayPriceSource,
} from "./prices/index.js";
import {
  adjustRiskStateForCashFlow,
  evaluateRisk,
  hasExecFeeReserveForOpen,
  initRiskState,
  loadRiskStateFile,
  saveRiskStateFile,
  type RiskState,
} from "./risk.js";
import {
  RpcHttpError,
  SimulationError,
  TransientRpcError,
  type Signer,
  type StellarClient,
} from "./stellar.js";
import { evaluateVerdict } from "./verdict.js";
import {
  computeEquity,
  createVenueAdapter,
  SimulatedVenueAdapter,
  ZENEX_DEFAULT_EXEC_FEE,
  type SignedReportRecord,
} from "./venues/index.js";

const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ERR_NETWORK",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
]);

const TRANSIENT_MESSAGE_PATTERNS: readonly RegExp[] = [
  /\b(txBadSeq|tx_bad_seq|TRY_AGAIN_LATER)\b/i,
  /\b(Transaction\s+NOT_FOUND|tx[_\s]+not[_\s]+found|transaction\s+not[_\s]+found)\b/i,
  /\b(StalePrice|stale\s+(?:price|report))\b/i,
  /\b(rpc\s+timeout|request\s+timeout|timed?\s*out)\b/i,
  /\b(?:HTTP|returned|status(?:\s+code)?)\s+(?:429|5\d{2})\b/i,
];

const JSON_RPC_INTERNAL_ERROR = -32603;

function isTransientHttpStatus(status: unknown): boolean {
  return typeof status === "number" && (status === 429 || (status >= 500 && status < 600));
}

function hasTransientNetworkCode(err: unknown, depth = 0): boolean {
  if (!err || typeof err !== "object" || depth > 4) return false;
  const rec = err as { code?: unknown; cause?: unknown };
  if (typeof rec.code === "string" && TRANSIENT_NETWORK_CODES.has(rec.code)) {
    return true;
  }
  return rec.cause !== undefined && hasTransientNetworkCode(rec.cause, depth + 1);
}

export function errorMessage(err: unknown): string {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : String(err);
}

export function isTransientError(err: unknown): boolean {
  if (err instanceof TransientRpcError) return true;
  if (err instanceof RpcHttpError) return isTransientHttpStatus(err.status);
  if (err instanceof SimulationError) return err.contractErrorCode === 740;
  if (!err || typeof err !== "object") return false;

  const rec = err as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
  };

  // stellar-sdk throws the raw JSON-RPC error object, not an Error.
  if (rec.code === JSON_RPC_INTERNAL_ERROR) return true;
  if (rec.name === "TimeoutError" || rec.name === "AbortError") return true;
  if (
    isTransientHttpStatus(rec.status) ||
    isTransientHttpStatus(rec.statusCode) ||
    isTransientHttpStatus(rec.response?.status)
  ) {
    return true;
  }
  if (hasTransientNetworkCode(err)) return true;

  if (
    err instanceof TypeError &&
    typeof rec.message === "string" &&
    /\b(fetch failed|failed to fetch|networkerror)\b/i.test(rec.message)
  ) {
    return true;
  }

  if (typeof rec.message === "string") {
    for (const pattern of TRANSIENT_MESSAGE_PATTERNS) {
      if (pattern.test(rec.message)) return true;
    }
  }
  return false;
}

export interface RunnerClock {
  now(tick: PriceTick): UnixSeconds;
}

const CLOCK_REGISTRY: Readonly<Record<RunModeSpec["network"], (clock: Clock) => RunnerClock>> = {
  none: () => ({ now: (tick) => tick.observedAt }),
  testnet: (clock) => clock,
  "mainnet-read": (clock) => clock,
};

export interface MandateSnapshot {
  readonly mandate: Mandate;
  readonly idleBalance: TokenAmount;
  readonly idleSupplies?: readonly IdleSupply[];
  readonly loan?: LoanSnapshot | null;
  readonly currentLedger?: LedgerSeq;
  readonly ledgerCloseTime?: UnixSeconds;
}

export interface MandateStateSource {
  read(): Promise<MandateSnapshot>;
}

interface MandateStateFactoryInput {
  readonly mandate: Mandate;
  readonly limits: () => Limits;
  readonly adapter: VenueAdapter;
  readonly mandateClient?: MandateClient;
  readonly stellar?: StellarClient;
}

function virtualState({ mandate, limits, adapter }: MandateStateFactoryInput): MandateStateSource {
  const sim = adapter as SimulatedVenueAdapter;
  return {
    async read() {
      return {
        mandate: { ...mandate, limits: limits(), mode: sim.mode, lifecycle: sim.lifecycle },
        idleBalance: sim.idleBalance,
        idleSupplies: sim.idleSupplies,
        loan: sim.loan,
      };
    },
  };
}

const MANDATE_STATE_REGISTRY: Readonly<
  Record<RunModeSpec["execution"], (input: MandateStateFactoryInput) => MandateStateSource>
> = {
  simulated: virtualState,
  testnet: ({ limits, mandateClient, stellar }) => {
    if (!mandateClient || !stellar) {
      throw new Error("Testnet mandate state source requires mandateClient and stellar");
    }
    return {
      async read(): Promise<MandateSnapshot> {
        const [mandate, { sequence, closeTime }] = await Promise.all([
          mandateClient.state({ loss: limits().loss }),
          stellar.latestLedger(),
        ]);
        const lendingPools = mandate.limits.venues
          .filter((v): v is Extract<Venue, { kind: "lending" }> => v.kind === "lending")
          .map((v) => v.pool);

        const [idleBalance, idleSupplies, loan] = await Promise.all([
          mandateClient.idleBalance(mandate.token),
          lendingPools.length > 0
            ? readMandateIdleSupplies(mandateClient, lendingPools)
            : Promise.resolve([]),
          lendingPools.length > 0
            ? readMandateLoanSnapshot(stellar, mandateClient, mandate.token, closeTime)
            : Promise.resolve(null),
        ]);
        return {
          mandate,
          idleBalance,
          idleSupplies,
          loan,
          currentLedger: sequence,
          ledgerCloseTime: closeTime,
        };
      },
    };
  },
  none: virtualState,
};

interface TickStreamDriver {
  drive(
    source: PriceSource,
    feedId: FeedId,
    onTick: (tick: PriceTick) => Promise<void>,
    shouldStop: () => boolean,
    signal?: AbortSignal,
  ): Promise<void>;
}

function driveAsyncSubscription(
  source: PriceSource,
  feedId: FeedId,
  onTick: (tick: PriceTick) => Promise<void>,
  shouldStop: () => boolean,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let busy = false;
    let finished = false;
    let unsub: (() => void) | null = null;
    let activeWork: Promise<void> | null = null;

    const finish = (err?: unknown) => {
      if (finished) return;
      finished = true;
      unsub?.();
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () => {
      if (activeWork) {
        void activeWork.finally(() => finish());
      } else {
        finish();
      }
    };

    if (signal?.aborted) {
      finish();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    unsub = source.subscribe(feedId, (tick) => {
      if (finished || busy || shouldStop() || signal?.aborted) return;
      busy = true;
      activeWork = onTick(tick)
        .then(() => {
          busy = false;
          if (shouldStop() || signal?.aborted) {
            finish();
          }
        })
        .catch((err) => {
          busy = false;
          finish(err);
        });
    });
  });
}

const TICK_DRIVER_REGISTRY: Readonly<Record<PriceSourceKind, TickStreamDriver>> = {
  replay: {
    async drive(source, feedId, onTick, shouldStop, signal): Promise<void> {
      const replay = source as ReplayPriceSource;
      const ticks = replay.ticksFor(feedId);
      for (const tick of ticks) {
        if (shouldStop() || signal?.aborted) break;
        await onTick(tick);
      }
    },
  },
  live: { drive: driveAsyncSubscription },
  scenario: { drive: driveAsyncSubscription },
  mainnet: { drive: driveAsyncSubscription },
};

export interface RunnerOptions<S> {
  readonly runMode: RunMode;
  readonly mandate: Mandate;
  readonly venue: Extract<Venue, { kind: "perp" }>;
  readonly strategy: Strategy<S>;
  readonly scenario?: string;
  readonly fixturePath?: string;
  readonly intervalMs?: number;
  /** Ignored in replay, where time is the time of each tick. */
  readonly clock?: Clock;
  readonly maxTicks?: number;
  readonly untilRoundTrip?: boolean;
  readonly initialSimulatedBalance?: TokenAmount;
  readonly initialSimulatedLoan?: LoanSnapshot | null;
  readonly decisionSink?: DecisionSink;
  readonly heartbeatSink?: HeartbeatSink;
  readonly riskStatePath?: string;
  readonly initialRiskState?: RiskState | null;
  readonly staleAfterSeconds?: number;
  readonly priceSource?: PriceSource;
  readonly contextSource?: MarketContextSource;
  readonly fetchFn?: typeof fetch;
  readonly priceSourceOptions?: CreatePriceSourceOptions;
  readonly venueAdapter?: VenueAdapter;
  readonly heartbeatController?: HeartbeatController;
  readonly continueOnTransientError?: boolean;
  readonly stellar?: StellarClient;
  readonly mandateClient?: MandateClient;
  readonly agentSigner?: Signer;
  readonly reportSignerSeed?: Uint8Array;
  readonly onDecision?: (decision: Decision) => void;
  readonly onHeartbeat?: (record: HeartbeatRecord) => void;
  readonly onSignedReport?: (record: SignedReportRecord) => void;
  readonly onError?: (err: unknown) => void;
  readonly signal?: AbortSignal;
}

export interface RunSummary {
  readonly runMode: RunMode;
  readonly ticksProcessed: number;
  readonly decisionsLogged: number;
  readonly opens: number;
  readonly closes: number;
  readonly modeChanges: number;
  readonly roundTripComplete: boolean;
  readonly finalEquity: TokenAmount;
  readonly finalMode: Mandate["mode"];
  readonly heartbeats: readonly HeartbeatRecord[];
}

export class Runner<S> {
  private readonly options: RunnerOptions<S>;
  private readonly spec: RunModeSpec;
  private readonly priceSourceKind: PriceSourceKind;
  private readonly priceSource: PriceSource;
  private readonly adapter: VenueAdapter;
  private readonly contextSource: MarketContextSource;
  private readonly clock: RunnerClock;
  private readonly stateSource: MandateStateSource;
  private readonly heartbeat: HeartbeatController;
  private readonly sink: DecisionSink;
  private readonly continueOnTransientError: boolean;

  private strategyState: S;
  private riskState: RiskState | null;
  private tickHolds = 0;
  private inFlightTick: Promise<void> = Promise.resolve();
  private decisionSeq = 0;
  private runStartedAt: UnixSeconds | null = null;
  private ticksProcessed = 0;
  private opens = 0;
  private closes = 0;
  private modeChanges = 0;
  private openedOnce = false;
  private roundTripComplete = false;
  private lastEquity: TokenAmount;
  private lastMode: Mandate["mode"];
  private limits: Limits;

  constructor(options: RunnerOptions<S>) {
    if (options.runMode === "shadow" && (options.agentSigner || options.reportSignerSeed ||
        options.mandateClient || options.stellar || options.heartbeatController || options.venueAdapter ||
        options.scenario || options.priceSource || options.fixturePath)) {
      throw new Error("Shadow requires keyless reads and the built-in virtual execution path");
    }
    this.options = options;
    const clock = options.clock ?? new Clock();
    this.spec = RUN_MODES[options.runMode];
    this.priceSourceKind = options.scenario ? "scenario" : this.spec.prices;
    this.sink = options.decisionSink ?? new InMemoryDecisionSink();
    this.continueOnTransientError =
      options.continueOnTransientError ?? options.runMode !== "replay";

    this.contextSource = options.contextSource ?? MARKET_CONTEXT_SOURCES[options.runMode]({
      market: options.venue.market,
      needs: options.strategy.needs,
      fetchFn: options.fetchFn,
      onError: options.onError,
      clock,
    });
    this.priceSource =
      options.priceSource ??
      createPriceSource(this.priceSourceKind, {
        intervalMs: options.intervalMs,
        scenario: options.scenario,
        fixturePath: options.fixturePath,
        ...options.priceSourceOptions,
        live: { fetchFn: options.fetchFn, onError: options.onError, ...options.priceSourceOptions?.live },
      });

    const handleSignedReport = (record: SignedReportRecord) => {
      this.sink.saveLatestReport?.(record);
      options.onSignedReport?.(record);
    };

    this.adapter =
      options.venueAdapter ??
      createVenueAdapter(this.spec.execution, {
        venue: options.venue,
        simulated: {
          initialBalance: options.initialSimulatedBalance,
          initialMode: options.mandate.mode,
          initialLifecycle: options.mandate.lifecycle,
          initialLoan: options.initialSimulatedLoan,
        },
        testnet:
          options.stellar && options.mandateClient && options.agentSigner && options.reportSignerSeed
            ? {
                stellar: options.stellar,
                mandateClient: options.mandateClient,
                agentSigner: options.agentSigner,
                reportSignerSeed: options.reportSignerSeed,
                onSignedReport: handleSignedReport,
              }
            : undefined,
      });

    this.clock = CLOCK_REGISTRY[this.spec.network](clock);
    this.limits = options.mandate.limits;
    this.stateSource = MANDATE_STATE_REGISTRY[this.spec.execution]({
      mandate: options.mandate,
      limits: () => this.limits,
      adapter: this.adapter,
      mandateClient: options.mandateClient,
      stellar: options.stellar,
    });

    this.heartbeat =
      options.heartbeatController ??
      createHeartbeatController(this.spec.execution, {
        live:
          options.stellar && options.mandateClient && options.agentSigner
            ? {
                stellar: options.stellar,
                mandateClient: options.mandateClient,
                agentSigner: options.agentSigner,
                heartbeatLedgers: options.mandate.limits.heartbeatLedgers,
                initialLastHeartbeatLedger: options.mandate.lastHeartbeatLedger,
                sink: options.heartbeatSink,
                onHeartbeat: options.onHeartbeat,
              }
            : undefined,
      });

    this.strategyState = options.strategy.init();
    this.riskState =
      options.initialRiskState !== undefined
        ? options.initialRiskState
        : options.riskStatePath
          ? loadRiskStateFile(options.riskStatePath)
          : null;
    this.lastEquity = options.initialSimulatedBalance ?? (0n as TokenAmount);
    this.lastMode = options.mandate.mode;
  }

  getVenueAdapter(): VenueAdapter {
    return this.adapter;
  }

  getHeartbeatController(): HeartbeatController {
    return this.heartbeat;
  }

  getRiskState(): RiskState | null {
    return this.riskState;
  }

  /** Takes effect on the next tick. The Strategy keeps what it has learned. */
  setLimits(limits: Limits): void {
    this.limits = limits;
  }

  /** The Strategy starts over from the next price, and no longer remembers the ones before it. */
  resetStrategy(): void {
    this.strategyState = this.options.strategy.init();
  }

  resetRiskState(equity: TokenAmount, at: UnixSeconds): RiskState {
    this.riskState = initRiskState(equity, at);
    if (this.options.riskStatePath) {
      saveRiskStateFile(this.options.riskStatePath, this.riskState);
    }
    return this.riskState;
  }

  recordCashFlow(equityBefore: TokenAmount, delta: TokenAmount): RiskState | null {
    if (!this.riskState) return null;
    this.riskState = adjustRiskStateForCashFlow(this.riskState, equityBefore, delta);
    if (this.options.riskStatePath) {
      saveRiskStateFile(this.options.riskStatePath, this.riskState);
    }
    return this.riskState;
  }

  private nextDecisionId(at: UnixSeconds): string {
    this.runStartedAt ??= at;
    this.decisionSeq += 1;
    return `d-${this.runStartedAt}-${String(this.decisionSeq).padStart(6, "0")}`;
  }

  private recordDecision(
    at: UnixSeconds,
    mandate: Mandate,
    observation: Observation,
    intent: Intent,
    rationale: string,
    verdict: Verdict,
    outcome: Outcome,
  ): Decision {
    const decision: Decision = {
      id: this.nextDecisionId(at),
      at,
      mandate: mandate.id,
      strategy: this.options.strategy.id,
      runMode: this.options.runMode,
      observation,
      intent,
      rationale,
      verdict,
      outcome,
    };
    this.sink.append(decision);
    this.options.onDecision?.(decision);
    return decision;
  }

  private async executeIntent(
    mandate: Mandate,
    obs: Observation,
    intent: Intent,
    snapshot: MandateSnapshot,
    lossTripped: boolean,
  ): Promise<{ verdict: Verdict; outcome: Outcome }> {
    const verdict = evaluateVerdict(mandate, obs, intent, {
      idleBalance: snapshot.idleBalance,
      idleSupplies: snapshot.idleSupplies,
      loan: snapshot.loan ?? null,
      currentLedger: snapshot.currentLedger,
      ledgerCloseTime: snapshot.ledgerCloseTime,
      lossTripped,
    });

    if (intent.kind === "hold" || verdict.kind === "blocked") {
      return { verdict, outcome: { kind: "skipped" } };
    }

    try {
      const outcome = await this.adapter.execute(mandate, intent, obs.tick);
      return { verdict, outcome };
    } catch (err) {
      if (err instanceof SimulationError) {
        return {
          verdict: { kind: "blocked", by: "chain", reason: err.message },
          outcome: { kind: "skipped" },
        };
      }
      this.options.onError?.(err);
      if (this.continueOnTransientError && isTransientError(err)) {
        return {
          verdict: { kind: "blocked", by: "chain", reason: `transient error: ${errorMessage(err)}` },
          outcome: { kind: "skipped" },
        };
      }
      throw err;
    }
  }

  private isSuccessfulExecution(outcome: Outcome): boolean {
    return (
      outcome.kind === "simulated" || outcome.kind === "shadow" ||
      (outcome.kind === "submitted" && outcome.status === "SUCCESS")
    );
  }

  /**
   * Skip ticks while an owner cash flow lands and is booked. A tick in between would read the
   * new balance against the old baselines and trip the loss limits.
   */
  async withTicksHeld<T>(fn: () => Promise<T>): Promise<T> {
    this.tickHolds += 1;
    try {
      await this.inFlightTick.catch(() => undefined);
      return await fn();
    } finally {
      this.tickHolds -= 1;
    }
  }

  async processTick(tick: PriceTick): Promise<void> {
    if (this.tickHolds > 0) return;
    this.inFlightTick = this.evaluateTick(tick);
    return this.inFlightTick;
  }

  private async evaluateTick(tick: PriceTick): Promise<void> {
    const at = this.clock.now(tick);
    let snapshot: MandateSnapshot;
    let positions: readonly PositionView[];
    let context: MarketContext;
    try {
      [snapshot, positions, context] = await Promise.all([
        this.stateSource.read(),
        this.adapter.positions(this.options.mandate.id),
        this.contextSource.latest(tick, this.options.strategy.needs),
      ]);
    } catch (err) {
      this.options.onError?.(err);
      if (this.continueOnTransientError && isTransientError(err)) {
        return;
      }
      throw err;
    }
    const lendingInput = {
      idleSupplies: snapshot.idleSupplies,
      loan: snapshot.loan ?? null,
    };
    let equity = computeEquity(snapshot.idleBalance, positions, tick, lendingInput);
    const hasLendingState =
      (snapshot.loan !== undefined && snapshot.loan !== null) ||
      snapshot.mandate.limits.venues.some((v) => v.kind === "lending");
    let obs: Observation = {
      ...context,
      tick,
      positions,
      equity,
      mode: snapshot.mandate.mode,
      ...(hasLendingState ? { loan: snapshot.loan ?? null } : {}),
    };

    const riskEval = evaluateRisk(this.riskState, obs, snapshot.mandate.limits, at, {
      staleAfterSeconds: this.options.staleAfterSeconds,
    });
    this.riskState = riskEval.state;
    if (this.options.riskStatePath) {
      saveRiskStateFile(this.options.riskStatePath, this.riskState);
    }

    if (riskEval.intent) {
      const { verdict, outcome } = await this.executeIntent(
        snapshot.mandate,
        obs,
        riskEval.intent,
        snapshot,
        this.riskState.lossTripped,
      );
      this.recordDecision(
        at,
        snapshot.mandate,
        obs,
        riskEval.intent,
        riskEval.rationale,
        verdict,
        outcome,
      );
      if (this.isSuccessfulExecution(outcome)) {
        this.modeChanges += 1;
        snapshot = {
          ...snapshot,
          mandate: { ...snapshot.mandate, mode: riskEval.intent.to },
        };
        obs = { ...obs, mode: riskEval.intent.to };
      }
    }

    const stratOut = this.options.strategy.decide(
      this.strategyState,
      obs,
      snapshot.mandate.limits,
    );
    this.strategyState = stratOut.state;

    let actionIntent: Intent = stratOut.intent;
    let actionRationale = stratOut.rationale;

    if (actionIntent.kind === "open" && !actionIntent.fundFrom) {
      const openIntent = actionIntent;
      const existingSide = obs.positions.find(
        (p) =>
          p.venue.kind === "perp" &&
          p.venue.market === openIntent.market &&
          p.side === openIntent.side,
      );
      const postOpenSides = obs.positions.length + (existingSide ? 0 : 1);
      if (!hasExecFeeReserveForOpen(snapshot.idleBalance, openIntent.margin, postOpenSides)) {
        const bestIdle = [...(snapshot.idleSupplies ?? [])]
          .filter((s) => s.amount > 0n)
          .sort((a, b) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0))[0];
        if (bestIdle) {
          actionIntent = { ...openIntent, fundFrom: bestIdle.pool };
        }
      }
    }

    if (actionIntent.kind === "reduce") {
      const recall = recallForReduce(
        snapshot.idleBalance, snapshot.idleSupplies ?? [], ZENEX_DEFAULT_EXEC_FEE,
      );
      if (recall) {
        actionIntent = recall.intent;
        actionRationale = `${recall.rationale}; next: ${stratOut.rationale}`;
      }
    }

    if (actionIntent.kind === "hold") {
      const idleAction = evaluateIdlePolicy(
        snapshot.mandate,
        obs,
        snapshot.idleBalance,
        actionIntent,
      );
      if (idleAction) {
        actionIntent = idleAction.intent;
        actionRationale = idleAction.rationale;
      }
    }

    const { verdict, outcome } = await this.executeIntent(
      snapshot.mandate,
      obs,
      actionIntent,
      snapshot,
      this.riskState.lossTripped,
    );
    this.recordDecision(
      at,
      snapshot.mandate,
      obs,
      actionIntent,
      actionRationale,
      verdict,
      outcome,
    );

    if (this.isSuccessfulExecution(outcome)) {
      if (actionIntent.kind === "open") {
        this.opens += 1;
        this.openedOnce = true;
      } else if (actionIntent.kind === "reduce") {
        this.closes += 1;
      }
    }

    if (this.isSuccessfulExecution(outcome) && actionIntent.kind !== "hold") {
      try {
        snapshot = await this.stateSource.read();
        positions = await this.adapter.positions(snapshot.mandate.id);
        equity = computeEquity(snapshot.idleBalance, positions, tick, {
          idleSupplies: snapshot.idleSupplies,
          loan: snapshot.loan ?? null,
        });
        if (this.openedOnce && this.closes > 0 && positions.length === 0) {
          this.roundTripComplete = true;
        }
      } catch (err) {
        this.options.onError?.(err);
        if (!this.continueOnTransientError || !isTransientError(err)) throw err;
      }
    }

    this.lastEquity = equity;
    this.lastMode = snapshot.mandate.mode;
    this.ticksProcessed += 1;
  }

  private shouldStop(): boolean {
    if (this.options.untilRoundTrip && this.roundTripComplete) return true;
    if (this.options.maxTicks !== undefined && this.ticksProcessed >= this.options.maxTicks) {
      return true;
    }
    return false;
  }

  async run(): Promise<RunSummary> {
    this.heartbeat.start();
    const driver = TICK_DRIVER_REGISTRY[this.priceSourceKind];
    try {
      await driver.drive(
        this.priceSource,
        this.options.venue.feedId,
        (tick) => this.processTick(tick),
        () => this.shouldStop(),
        this.options.signal,
      );
    } finally {
      await this.heartbeat.stop();
    }

    return {
      runMode: this.options.runMode,
      ticksProcessed: this.ticksProcessed,
      decisionsLogged: this.decisionSeq,
      opens: this.opens,
      closes: this.closes,
      modeChanges: this.modeChanges,
      roundTripComplete: this.roundTripComplete,
      finalEquity: this.lastEquity,
      finalMode: this.lastMode,
      heartbeats: this.heartbeat.records(),
    };
  }
}
