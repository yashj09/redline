import {
  parseStrategyId,
  parseTokenAmount,
  type ContractId,
  type Intent,
  type Limits,
  type Observation,
  type Strategy,
  type TokenAmount,
} from "../domain.js";
import { collateralValueUsdc, loanHealth } from "../lending.js";
import { amountMetric, positionFor, priceMetric } from "./common.js";

const BPS_DENOM = 10_000n;

export const DEFAULT_HEDGE_TRIGGER_HEALTH = 1.35;
export const DEFAULT_HEDGE_RELEASE_HEALTH = 1.5;
export const DEFAULT_HEDGE_TARGET_LEVERAGE_BPS = 33_333; // ~3x

export interface HedgeConfig {
  readonly market: ContractId;
  readonly triggerHealth: number;
  readonly releaseHealth: number;
  readonly targetLeverageBps: number;
}

export interface HedgeState {
  readonly ticksSeen: number;
  readonly lastHealth: number | null;
}

function sizeHedgeOrder(
  targetNotional: TokenAmount,
  targetLeverageBps: number,
  limits: Limits,
): { notional: TokenAmount; margin: TokenAmount } {
  const capNotional =
    limits.maxOrderNotional < limits.maxPositionNotional
      ? limits.maxOrderNotional
      : limits.maxPositionNotional;
  const notional = targetNotional <= capNotional ? targetNotional : capNotional;

  const effectiveLev = Math.min(targetLeverageBps, limits.maxLeverageBps);
  const desiredMargin =
    (notional * BPS_DENOM + BigInt(effectiveLev) - 1n) / BigInt(effectiveLev);
  const minMargin =
    (notional * BPS_DENOM + BigInt(limits.maxLeverageBps) - 1n) / BigInt(limits.maxLeverageBps);
  const margin = desiredMargin >= minMargin ? desiredMargin : minMargin;
  return {
    notional: parseTokenAmount(notional),
    margin: parseTokenAmount(margin),
  };
}

export function createHedgeStrategy(
  options: { readonly market: ContractId } & Partial<Omit<HedgeConfig, "market">>,
): Strategy<HedgeState> {
  const config: HedgeConfig = {
    market: options.market,
    triggerHealth: options.triggerHealth ?? DEFAULT_HEDGE_TRIGGER_HEALTH,
    releaseHealth: options.releaseHealth ?? DEFAULT_HEDGE_RELEASE_HEALTH,
    targetLeverageBps: options.targetLeverageBps ?? DEFAULT_HEDGE_TARGET_LEVERAGE_BPS,
  };
  if (config.releaseHealth <= config.triggerHealth) {
    throw new RangeError("Hedge releaseHealth must be greater than triggerHealth");
  }

  return {
    id: parseStrategyId("loan-protection"),
    name: "Loan Protection",

    init(): HedgeState {
      return { ticksSeen: 0, lastHealth: null };
    },

    decide(
      prev: HedgeState,
      obs: Observation,
      limits: Limits,
    ): { state: HedgeState; intent: Intent; rationale: string } {
      const loan = obs.loan ?? null;
      const health = loan ? loanHealth(loan, obs.tick.price) : null;
      const state: HedgeState = {
        ticksSeen: prev.ticksSeen + 1,
        lastHealth: health,
      };
      const position = positionFor(obs, config.market);
      const metrics =
        health !== null
          ? `px=$${priceMetric(obs.tick.price)}, health=${health.toFixed(3)}, trigger=${config.triggerHealth.toFixed(2)}, release=${config.releaseHealth.toFixed(2)}`
          : `px=$${priceMetric(obs.tick.price)}, no loan`;

      const closePos = (reason: string) => {
        if (!position) {
          return { state, intent: { kind: "hold" as const }, rationale: `${reason} (${metrics})` };
        }
        if (obs.tick.observedAt <= position.unlocksAt) {
          return {
            state,
            intent: { kind: "hold" as const },
            rationale: `position locked until ${position.unlocksAt} (now=${obs.tick.observedAt}, ${metrics})`,
          };
        }
        return {
          state,
          intent: {
            kind: "reduce" as const,
            market: config.market,
            side: position.side,
            notional: "all" as const,
          },
          rationale: `close ${position.side} on ${reason} (${metrics})`,
        };
      };

      if (obs.mode === "Paused" || obs.mode === "Stopped") {
        return { state, intent: { kind: "hold" }, rationale: `mode=${obs.mode}, holding (${metrics})` };
      }

      if (!loan || loan.debt <= 0n || loan.collateralAmount <= 0n) {
        if (position) return closePos("no active loan");
        return { state, intent: { kind: "hold" }, rationale: `no active loan (${metrics})` };
      }

      // In ReduceOnly, keep an existing short hedge because closing it would re-expose the loan collateral.
      if (obs.mode === "ReduceOnly") {
        if (position?.side === "short") {
          return {
            state,
            intent: { kind: "hold" },
            rationale: `mode=ReduceOnly, keeping short hedge to protect loan (${metrics})`,
          };
        }
        if (position?.side === "long") {
          return closePos("mode=ReduceOnly");
        }
        return {
          state,
          intent: { kind: "hold" },
          rationale: `flat in mode=ReduceOnly, no opens allowed (${metrics})`,
        };
      }

      if (position) {
        if (position.side === "long") {
          return closePos("unexpected long in hedge strategy");
        }
        if (health !== null && health >= config.releaseHealth) {
          return closePos("loan health recovered above release");
        }
        return {
          state,
          intent: { kind: "hold" },
          rationale: `keeping short hedge inside hysteresis band (${metrics})`,
        };
      }

      if (health !== null && health < config.triggerHealth) {
        const targetNotional = collateralValueUsdc(loan.collateralAmount, obs.tick.price);
        if (targetNotional <= 0n) {
          return { state, intent: { kind: "hold" }, rationale: `zero collateral value (${metrics})` };
        }
        const { notional, margin } = sizeHedgeOrder(
          targetNotional,
          config.targetLeverageBps,
          limits,
        );
        return {
          state,
          intent: {
            kind: "open",
            market: config.market,
            side: "short",
            notional,
            margin,
          },
          rationale: `open short hedge notional=${amountMetric(notional)} margin=${amountMetric(margin)} USDC (target=${amountMetric(targetNotional)}) on loan health below trigger (${metrics})`,
        };
      }

      return {
        state,
        intent: { kind: "hold" },
        rationale: `loan health above trigger (${metrics})`,
      };
    },
  };
}
