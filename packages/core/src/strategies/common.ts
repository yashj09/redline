import {
  parseTokenAmount, type ContractId, type Intent, type Limits, type Observation,
  type PositionView, type Price18, type Side, type TokenAmount,
} from "../domain.js";
import { price18ToDecimal } from "../prices/decimal.js";

const BPS_DENOM = 10_000n;

export interface OrderConfig {
  readonly market: ContractId;
  readonly orderNotional: TokenAmount;
  readonly orderMargin: TokenAmount;
  readonly allowShort: boolean;
}

export const DEFAULT_ORDER = {
  orderNotional: parseTokenAmount(100_000_000n),
  orderMargin: parseTokenAmount(30_000_000n),
  allowShort: true,
};

export const priceMetric = (price: Price18) => price18ToDecimal(price, 5);
export const amountMetric = (amount: TokenAmount) => (Number(amount) / 1e7).toFixed(2);

export function clampOrderSize(
  config: OrderConfig,
  limits: Limits,
): { notional: TokenAmount; margin: TokenAmount } {
  const maxOrder = limits.maxOrderNotional;
  const maxPos = limits.maxPositionNotional;
  const capNotional = maxOrder < maxPos ? maxOrder : maxPos;
  const notional = config.orderNotional <= capNotional ? config.orderNotional : capNotional;

  const minMargin =
    (notional * BPS_DENOM + BigInt(limits.maxLeverageBps) - 1n) / BigInt(limits.maxLeverageBps);
  const margin = config.orderMargin >= minMargin ? config.orderMargin : minMargin;
  return {
    notional: parseTokenAmount(notional),
    margin: parseTokenAmount(margin),
  };
}

export function positionFor(obs: Observation, market: ContractId) {
  return obs.positions.find(p => p.venue.kind === "perp" && p.venue.market === market);
}

export function actions<S>(state: S, obs: Observation, config: OrderConfig, limits: Limits, metrics: string) {
  const position = positionFor(obs, config.market);
  const decision = (intent: Intent, rationale: string) => ({ state, intent, rationale });
  const hold = (reason: string) => decision({ kind: "hold" }, metrics ? `${reason} (${metrics})` : reason);

  function close(pos: PositionView, reason: string) {
    if (obs.tick.observedAt <= pos.unlocksAt) {
      return decision({ kind: "hold" },
        `position locked until ${pos.unlocksAt} (now=${obs.tick.observedAt}, ${metrics})`);
    }
    return decision({ kind: "reduce", market: config.market, side: pos.side, notional: "all" },
      `close ${pos.side} on ${reason} (${metrics})`);
  }

  function gate() {
    if (obs.mode === "Paused" || obs.mode === "Stopped") return hold(`mode=${obs.mode}, holding`);
    if (obs.mode === "ReduceOnly") {
      return position ? close(position, "mode=ReduceOnly") : hold("flat in mode=ReduceOnly, no opens allowed");
    }
    return null;
  }

  function open(side: Side, reason: string) {
    if (side === "short" && !config.allowShort) return hold("shorts disabled");
    const { notional, margin } = clampOrderSize(config, limits);
    return decision({ kind: "open", market: config.market, side, notional, margin },
      `open ${side} notional=${amountMetric(notional)} margin=${amountMetric(margin)} USDC on ${reason} (${metrics})`);
  }

  return { position, gate, open, close, hold };
}
