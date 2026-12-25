import {
  parseStrategyId,
  parseTokenAmount,
  type ContractId,
  type Intent,
  type Limits,
  type LoanSnapshot,
  type Observation,
  type PositionView,
  type Price18,
  type Strategy,
  type TokenAmount,
} from "../domain.js";
import { collateralValueUsdc, loanHealth } from "../lending.js";
import { PRICE_SCALE } from "../prices/decimal.js";
import { amountMetric, positionFor, priceMetric } from "./common.js";

const BPS_DENOM = 10_000n;

export const DEFAULT_HEDGE_TRIGGER_HEALTH = 1.35;
export const DEFAULT_HEDGE_RELEASE_HEALTH = 1.5;
export const DEFAULT_HEDGE_TARGET_LEVERAGE_BPS = 33_333; // ~3x
const MIN_HEDGE_STEP = 10_000_000n; // Zenex rejects orders under 1 USDC.
const MIN_HEDGE_STEP_DIVISOR = 20n; // Ignore gaps under 5% of the target.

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

function shortedCollateral(position: PositionView | undefined): bigint {
  if (position?.side !== "short" || position.entryPrice <= 0n) return 0n;
  return (position.notional * PRICE_SCALE) / position.entryPrice;
}

/** Share of the loan's collateral, in XLM, that the short offsets. */
export function hedgeCoveragePct(
  loan: Pick<LoanSnapshot, "collateralAmount">,
  position: PositionView | undefined,
): number {
  if (loan.collateralAmount <= 0n) return 0;
  return Number((shortedCollateral(position) * 10_000n) / loan.collateralAmount) / 100;
}

function sizeHedgeOrder(
  loan: LoanSnapshot,
  position: PositionView | undefined,
  price: Price18,
  targetLeverageBps: number,
  limits: Limits,
): { notional: TokenAmount; margin: TokenAmount } | null {
  const uncovered = loan.collateralAmount - shortedCollateral(position);
  const gap = uncovered > 0n ? (uncovered * price) / PRICE_SCALE : 0n;
  const room = limits.maxPositionNotional - (position?.notional ?? 0n);
  const notional = [gap, room, limits.maxOrderNotional].reduce((a, b) => (b < a ? b : a));
  const target = collateralValueUsdc(loan.collateralAmount, price);
  if (notional < MIN_HEDGE_STEP || notional * MIN_HEDGE_STEP_DIVISOR < target) return null;

  const effectiveLev = Math.min(targetLeverageBps, limits.maxLeverageBps);
  const margin = (notional * BPS_DENOM + BigInt(effectiveLev) - 1n) / BigInt(effectiveLev);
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
    needs: { spot: false, perp: false },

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

      if (position?.side === "long") {
        return closePos("unexpected long in hedge strategy");
      }
      if (position && health !== null && health >= config.releaseHealth) {
        return closePos("loan health recovered above release");
      }

      const covered = `covered=${hedgeCoveragePct(loan, position).toFixed(0)}%`;
      if (health !== null && health < config.triggerHealth) {
        const order = sizeHedgeOrder(
          loan, position, obs.tick.price, config.targetLeverageBps, limits,
        );
        if (order) {
          const target = collateralValueUsdc(loan.collateralAmount, obs.tick.price);
          return {
            state,
            intent: { kind: "open", market: config.market, side: "short", ...order },
            rationale: `${position ? "add to" : "open"} short hedge notional=${amountMetric(order.notional)} margin=${amountMetric(order.margin)} USDC (target=${amountMetric(target)}, ${covered}) on loan health below trigger (${metrics})`,
          };
        }
      }
      if (position) {
        return { state, intent: { kind: "hold" }, rationale: `keeping short hedge (${covered}, ${metrics})` };
      }

      return {
        state,
        intent: { kind: "hold" },
        rationale: `loan health above trigger (${metrics})`,
      };
    },
  };
}
