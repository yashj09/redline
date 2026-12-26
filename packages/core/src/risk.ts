import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  MODES,
  parseTokenAmount,
  parseUnixSeconds,
  type Intent,
  type Limits,
  type Mode,
  type Observation,
  type TokenAmount,
  type UnixSeconds,
} from "./domain.js";
import { ZENEX_DEFAULT_EXEC_FEE } from "./venues/zenex.js";

export const DEFAULT_STALE_FEED_SECONDS = 60;
const SECONDS_PER_DAY = 86_400;
const BPS_DENOM = 10_000n;

export interface RiskState {
  readonly highWaterMark: TokenAmount;
  readonly dayStartUtcDay: number;
  readonly dayStartEquity: TokenAmount;
  readonly lossTripped: boolean;
  readonly lastFreshTickAt: UnixSeconds | null;
}

export interface RiskRuleHit {
  readonly rule: "drawdown" | "daily-loss" | "flat-after-loss" | "stale-feed";
  readonly requiredMode: Mode;
  readonly reason: string;
}

export interface RiskEvaluation extends LossUsage {
  readonly state: RiskState;
  readonly hits: readonly RiskRuleHit[];
  readonly requiredMode: Mode;
  readonly intent: Extract<Intent, { kind: "set-mode" }> | null;
  readonly rationale: string;
}

/** How much of the loss limits is used up. */
export interface LossUsage {
  readonly dailyLoss: TokenAmount;
  readonly drawdownBps: number;
}

/** Moves the baselines on to this equity and measures the loss against them. */
export function measureLoss(
  state: RiskState,
  equity: TokenAmount,
  now: UnixSeconds,
): LossUsage & Pick<RiskState, "highWaterMark" | "dayStartUtcDay" | "dayStartEquity"> {
  const currentDay = utcDayOf(now);
  const rolledDay = currentDay > state.dayStartUtcDay;
  const dayStartEquity = rolledDay ? equity : state.dayStartEquity;
  const highWaterMark = equity > state.highWaterMark ? equity : state.highWaterMark;
  return {
    highWaterMark,
    dayStartUtcDay: rolledDay ? currentDay : state.dayStartUtcDay,
    dayStartEquity,
    drawdownBps:
      highWaterMark > 0n && equity < highWaterMark
        ? Number(((highWaterMark - equity) * BPS_DENOM) / highWaterMark)
        : 0,
    dailyLoss: parseTokenAmount(dayStartEquity > equity ? dayStartEquity - equity : 0n),
  };
}

export interface RiskEngineOptions {
  readonly staleAfterSeconds?: number;
}

export function utcDayOf(ts: UnixSeconds): number {
  return Math.floor(ts / SECONDS_PER_DAY);
}

export function initRiskState(initialEquity: TokenAmount, now: UnixSeconds): RiskState {
  return {
    highWaterMark: initialEquity,
    dayStartUtcDay: utcDayOf(now),
    dayStartEquity: initialEquity,
    lossTripped: false,
    lastFreshTickAt: null,
  };
}

/**
 * Moves the baselines with an Owner deposit (+delta) or withdrawal (-delta), so it is neither profit nor loss.
 * The daily loss is an amount and stays the same amount. Drawdown is a share of the high-water mark, so the mark
 * scales with the equity. It rounds down, so that rounding can never trip the brake.
 */
export function adjustRiskStateForCashFlow(
  state: RiskState,
  equityBefore: TokenAmount,
  delta: TokenAmount,
): RiskState {
  const nextHwm =
    equityBefore > 0n
      ? (state.highWaterMark * (equityBefore + delta)) / equityBefore
      : state.highWaterMark + delta;
  const nextDayStart = state.dayStartEquity + delta;
  return {
    ...state,
    highWaterMark: parseTokenAmount(nextHwm > 0n ? nextHwm : 0n),
    dayStartEquity: parseTokenAmount(nextDayStart > 0n ? nextDayStart : 0n),
  };
}

export function requiredExecFeeReserve(
  postOpenSides: number,
  execFee: TokenAmount = ZENEX_DEFAULT_EXEC_FEE,
): TokenAmount {
  const sides = Math.max(0, Math.floor(postOpenSides));
  // Reserve 0.01 USDC per open side (for unwind) plus one extra order fee.
  return parseTokenAmount(BigInt(sides + 1) * execFee);
}

export function hasExecFeeReserveForOpen(
  idleBalance: TokenAmount,
  margin: TokenAmount,
  postOpenSides: number,
  execFee: TokenAmount = ZENEX_DEFAULT_EXEC_FEE,
): boolean {
  const remaining = idleBalance - margin - execFee;
  return remaining >= requiredExecFeeReserve(postOpenSides, execFee);
}

function stricterMode(a: Mode, b: Mode): Mode {
  return MODES.indexOf(a) >= MODES.indexOf(b) ? a : b;
}

interface RuleContext {
  readonly obs: Observation;
  readonly limits: Limits;
  readonly now: UnixSeconds;
  readonly drawdownBps: number;
  readonly dailyLoss: bigint;
  readonly prevLossTripped: boolean;
  readonly staleAfterSeconds: number;
}

type RiskRule = (ctx: RuleContext) => RiskRuleHit | null;

const RISK_RULES: readonly RiskRule[] = [
  (ctx) => {
    if (ctx.drawdownBps > ctx.limits.loss.maxDrawdownBps) {
      return {
        rule: "drawdown",
        requiredMode: "ReduceOnly",
        reason: `drawdown ${ctx.drawdownBps} bps > cap ${ctx.limits.loss.maxDrawdownBps} bps`,
      };
    }
    return null;
  },
  (ctx) => {
    if (ctx.dailyLoss > ctx.limits.loss.maxDailyLoss) {
      return {
        rule: "daily-loss",
        requiredMode: "ReduceOnly",
        reason: `daily loss ${(Number(ctx.dailyLoss) / 1e7).toFixed(4)} USDC > cap ${(Number(ctx.limits.loss.maxDailyLoss) / 1e7).toFixed(4)} USDC`,
      };
    }
    return null;
  },
  (ctx) => {
    if (ctx.obs.mode === "ReduceOnly" && ctx.prevLossTripped && ctx.obs.positions.length === 0) {
      return {
        rule: "flat-after-loss",
        requiredMode: "Stopped",
        reason: "already ReduceOnly after loss trip and now flat",
      };
    }
    return null;
  },
  (ctx) => {
    const ageSec = ctx.now - ctx.obs.tick.observedAt;
    if (ageSec > ctx.staleAfterSeconds) {
      return {
        rule: "stale-feed",
        requiredMode: "Paused",
        reason: `price tick stale by ${ageSec}s > ${ctx.staleAfterSeconds}s`,
      };
    }
    return null;
  },
];

export function evaluateRisk(
  prev: RiskState | null,
  obs: Observation,
  limits: Limits,
  now: UnixSeconds = obs.tick.observedAt,
  options: RiskEngineOptions = {},
): RiskEvaluation {
  const staleAfterSeconds = options.staleAfterSeconds ?? DEFAULT_STALE_FEED_SECONDS;
  const base = prev ?? initRiskState(obs.equity, now);
  const { drawdownBps, dailyLoss, ...baselines } = measureLoss(base, obs.equity, now);

  const ctx: RuleContext = {
    obs,
    limits,
    now,
    drawdownBps,
    dailyLoss,
    prevLossTripped: base.lossTripped,
    staleAfterSeconds,
  };

  const hits: RiskRuleHit[] = [];
  for (const rule of RISK_RULES) {
    const hit = rule(ctx);
    if (hit) hits.push(hit);
  }

  let requiredMode: Mode = "Normal";
  for (const hit of hits) {
    requiredMode = stricterMode(requiredMode, hit.requiredMode);
  }

  const lossRuleFired = hits.some((h) => h.rule === "drawdown" || h.rule === "daily-loss");
  // Preserve lossTripped while still in ReduceOnly/Stopped; clear if owner re-armed to Normal and no loss rule fires.
  const nextLossTripped = lossRuleFired || (base.lossTripped && obs.mode !== "Normal");
  const isFresh = now - obs.tick.observedAt <= staleAfterSeconds;

  const nextState: RiskState = {
    ...baselines,
    lossTripped: nextLossTripped,
    lastFreshTickAt: isFresh ? obs.tick.observedAt : base.lastFreshTickAt,
  };

  const shouldTighten = MODES.indexOf(requiredMode) > MODES.indexOf(obs.mode);
  const intent: Extract<Intent, { kind: "set-mode" }> | null = shouldTighten
    ? { kind: "set-mode", to: requiredMode }
    : null;
  const rationale =
    hits.length > 0
      ? `risk rule(s): ${hits.map((h) => h.reason).join("; ")}`
      : `risk ok (drawdown=${drawdownBps} bps, dailyLoss=${(Number(dailyLoss) / 1e7).toFixed(4)} USDC)`;

  return {
    state: nextState,
    hits,
    requiredMode,
    intent,
    rationale,
    drawdownBps,
    dailyLoss,
  };
}

interface SerializedRiskState {
  highWaterMark: string;
  dayStartUtcDay: number;
  dayStartEquity: string;
  lossTripped: boolean;
  lastFreshTickAt: number | null;
}

export function serializeRiskState(state: RiskState): string {
  const payload: SerializedRiskState = {
    highWaterMark: state.highWaterMark.toString(),
    dayStartUtcDay: state.dayStartUtcDay,
    dayStartEquity: state.dayStartEquity.toString(),
    lossTripped: state.lossTripped,
    lastFreshTickAt: state.lastFreshTickAt,
  };
  return JSON.stringify(payload, null, 2) + "\n";
}

export function deserializeRiskState(raw: string): RiskState {
  const parsed = JSON.parse(raw) as SerializedRiskState;
  return {
    highWaterMark: parseTokenAmount(parsed.highWaterMark),
    dayStartUtcDay: parsed.dayStartUtcDay,
    dayStartEquity: parseTokenAmount(parsed.dayStartEquity),
    lossTripped: Boolean(parsed.lossTripped),
    lastFreshTickAt:
      parsed.lastFreshTickAt !== null && parsed.lastFreshTickAt !== undefined
        ? parseUnixSeconds(parsed.lastFreshTickAt)
        : null,
  };
}

export function loadRiskStateFile(filePath: string): RiskState | null {
  if (!existsSync(filePath)) return null;
  return deserializeRiskState(readFileSync(filePath, "utf8"));
}

export function saveRiskStateFile(filePath: string, state: RiskState): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, serializeRiskState(state), "utf8");
}
