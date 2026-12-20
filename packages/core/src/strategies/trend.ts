import {
  parseStrategyId,
  parseTokenAmount,
  type ContractId,
  type Intent,
  type Limits,
  type Observation,
  type Price18,
  type Strategy,
  type StrategyId,
  type TokenAmount,
} from "../domain.js";
import { price18ToDecimal } from "../prices/decimal.js";

const BPS_DENOM = 10_000n;

export interface TrendStrategyConfig {
  readonly market: ContractId;
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly entryThresholdBps: number;
  readonly exitThresholdBps: number;
  readonly orderNotional: TokenAmount;
  readonly orderMargin: TokenAmount;
  readonly warmupTicks: number;
  readonly allowShort: boolean;
}

export interface TrendState {
  readonly fastEma: Price18 | null;
  readonly slowEma: Price18 | null;
  readonly ticksSeen: number;
}

export function defaultTrendConfig(market: ContractId): TrendStrategyConfig {
  return {
    market,
    fastPeriod: 3,
    slowPeriod: 8,
    entryThresholdBps: 12,
    exitThresholdBps: -6,
    orderNotional: parseTokenAmount(100_000_000n), // 10 USDC
    orderMargin: parseTokenAmount(30_000_000n), // 3 USDC (~3.33x)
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

function clampOrderSize(
  config: TrendStrategyConfig,
  limits: Limits,
): { notional: TokenAmount; margin: TokenAmount } {
  const maxOrder = limits.maxOrderNotional;
  const maxPos = limits.maxPositionNotional;
  const capNotional = maxOrder < maxPos ? maxOrder : maxPos;
  const notional = config.orderNotional <= capNotional ? config.orderNotional : capNotional;

  // Ensure notional * 10_000 <= margin * maxLeverageBps.
  const minMargin =
    (notional * BPS_DENOM + BigInt(limits.maxLeverageBps) - 1n) / BigInt(limits.maxLeverageBps);
  const margin = config.orderMargin >= minMargin ? config.orderMargin : minMargin;
  return {
    notional: parseTokenAmount(notional),
    margin: parseTokenAmount(margin),
  };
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
      const px = price18ToDecimal(obs.tick.price, 5);
      const fStr = price18ToDecimal(fastEma, 5);
      const sStr = price18ToDecimal(slowEma, 5);
      const metrics = `px=${px} fast=${fStr} slow=${sStr} spread=${spreadBps}bps`;

      if (obs.mode === "Paused" || obs.mode === "Stopped") {
        return {
          state,
          intent: { kind: "hold" },
          rationale: `mode=${obs.mode}, holding (${metrics})`,
        };
      }

      const marketPos = obs.positions.find(
        (p) => p.venue.kind === "perp" && p.venue.market === config.market,
      );

      if (marketPos) {
        const shouldCloseForMode = obs.mode === "ReduceOnly";
        const shouldCloseForSignal =
          marketPos.side === "long"
            ? spreadBps <= config.exitThresholdBps
            : spreadBps >= -config.exitThresholdBps;

        if (shouldCloseForMode || shouldCloseForSignal) {
          if (obs.tick.observedAt <= marketPos.unlocksAt) {
            return {
              state,
              intent: { kind: "hold" },
              rationale: `position locked until ${marketPos.unlocksAt} (now=${obs.tick.observedAt}, ${metrics})`,
            };
          }
          const trigger = shouldCloseForMode
            ? "mode=ReduceOnly"
            : `reversal (${spreadBps}bps <= ${config.exitThresholdBps}bps)`;
          return {
            state,
            intent: {
              kind: "reduce",
              market: config.market,
              side: marketPos.side,
              notional: "all",
            },
            rationale: `close ${marketPos.side} on ${trigger} (${metrics})`,
          };
        }

        return {
          state,
          intent: { kind: "hold" },
          rationale: `hold ${marketPos.side} notional=${(Number(marketPos.notional) / 1e7).toFixed(2)} USDC (${metrics})`,
        };
      }

      if (obs.mode !== "Normal") {
        return {
          state,
          intent: { kind: "hold" },
          rationale: `flat in mode=${obs.mode}, no opens allowed (${metrics})`,
        };
      }

      if (ticksSeen < config.warmupTicks) {
        return {
          state,
          intent: { kind: "hold" },
          rationale: `warmup ${ticksSeen}/${config.warmupTicks} (${metrics})`,
        };
      }

      if (spreadBps >= config.entryThresholdBps) {
        const { notional, margin } = clampOrderSize(config, limits);
        return {
          state,
          intent: {
            kind: "open",
            market: config.market,
            side: "long",
            notional,
            margin,
          },
          rationale: `open long notional=${(Number(notional) / 1e7).toFixed(2)} margin=${(Number(margin) / 1e7).toFixed(2)} USDC on uptrend ${spreadBps}bps >= ${config.entryThresholdBps}bps (${metrics})`,
        };
      }

      if (config.allowShort && spreadBps <= -config.entryThresholdBps) {
        const { notional, margin } = clampOrderSize(config, limits);
        return {
          state,
          intent: {
            kind: "open",
            market: config.market,
            side: "short",
            notional,
            margin,
          },
          rationale: `open short notional=${(Number(notional) / 1e7).toFixed(2)} margin=${(Number(margin) / 1e7).toFixed(2)} USDC on downtrend ${spreadBps}bps <= -${config.entryThresholdBps}bps (${metrics})`,
        };
      }

      return {
        state,
        intent: { kind: "hold" },
        rationale: `flat, spread ${spreadBps}bps inside entry threshold ${config.entryThresholdBps}bps (${metrics})`,
      };
    },
  };
}
