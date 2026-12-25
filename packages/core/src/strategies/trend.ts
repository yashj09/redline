import {
  parseStrategyId,
  type ContractId,
  type Intent,
  type Limits,
  type Observation,
  type Price18,
  type Strategy,
  type StrategyId,
} from "../domain.js";
import { actions, amountMetric, DEFAULT_ORDER, priceMetric, type OrderConfig } from "./common.js";

const BPS_DENOM = 10_000n;

export interface TrendStrategyConfig extends OrderConfig {
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly entryThresholdBps: number;
  readonly exitThresholdBps: number;
  readonly warmupTicks: number;
}

export interface TrendState {
  readonly fastEma: Price18 | null;
  readonly slowEma: Price18 | null;
  readonly ticksSeen: number;
}

export function defaultTrendConfig(market: ContractId): TrendStrategyConfig {
  return {
    ...DEFAULT_ORDER,
    market,
    fastPeriod: 3,
    slowPeriod: 8,
    entryThresholdBps: 12,
    exitThresholdBps: -6,
    warmupTicks: 3,
    allowShort: false,
  };
}

function updateEma(prev: Price18 | null, price: Price18, period: number): Price18 {
  if (prev === null) return price;
  const p = BigInt(period);
  const next = (price * 2n + prev * (p - 1n)) / (p + 1n);
  return (next > 0n ? next : 1n) as Price18;
}

function emaSpreadBps(fast: Price18, slow: Price18): number {
  return Number(((fast - slow) * BPS_DENOM) / slow);
}

export function createTrendStrategy(
  partialConfig: Partial<TrendStrategyConfig> & { readonly market: ContractId },
): Strategy<TrendState> {
  const config: TrendStrategyConfig = {
    ...defaultTrendConfig(partialConfig.market),
    ...partialConfig,
  };
  const id: StrategyId = parseStrategyId("trend-follower");

  return {
    id,
    name: `Trend Follower (EMA ${config.fastPeriod}/${config.slowPeriod})`,
    needs: { spot: false, perp: false },
    init(): TrendState {
      return { fastEma: null, slowEma: null, ticksSeen: 0 };
    },
    decide(
      prev: TrendState,
      obs: Observation,
      limits: Limits,
    ): { state: TrendState; intent: Intent; rationale: string } {
      const fastEma = updateEma(prev.fastEma, obs.tick.price, config.fastPeriod);
      const slowEma = updateEma(prev.slowEma, obs.tick.price, config.slowPeriod);
      const ticksSeen = prev.ticksSeen + 1;
      const state: TrendState = { fastEma, slowEma, ticksSeen };

      const spreadBps = emaSpreadBps(fastEma, slowEma);
      const px = priceMetric(obs.tick.price);
      const fStr = priceMetric(fastEma);
      const sStr = priceMetric(slowEma);
      const metrics = `px=${px} fast=${fStr} slow=${sStr} spread=${spreadBps}bps`;

      const { position, gate, hold, open, close } = actions(state, obs, config, limits, metrics);
      const gated = gate();
      if (gated) return gated;
      if (position) {
        const reversal = position.side === "long"
          ? spreadBps <= config.exitThresholdBps
          : spreadBps >= -config.exitThresholdBps;
        if (reversal) return close(position, `reversal (${spreadBps}bps)`);
        return hold(`hold ${position.side} notional=${amountMetric(position.notional)} USDC`);
      }
      if (ticksSeen < config.warmupTicks) return hold(`warmup ${ticksSeen}/${config.warmupTicks}`);
      if (spreadBps >= config.entryThresholdBps) {
        return open("long", `uptrend ${spreadBps}bps >= ${config.entryThresholdBps}bps`);
      }
      if (config.allowShort && spreadBps <= -config.entryThresholdBps) {
        return open("short", `downtrend ${spreadBps}bps <= -${config.entryThresholdBps}bps`);
      }
      return hold(`flat, spread ${spreadBps}bps inside entry threshold ${config.entryThresholdBps}bps`);
    },
  };
}
