import { parseStrategyId, type PerpMarketSnapshot, type Side, type SidePair, type Strategy } from "../domain.js";
import { PRICE_SCALE } from "../prices/decimal.js";
import { actions, clampOrderSize, DEFAULT_ORDER, positionFor, type OrderConfig } from "./common.js";

export interface CarryConfig extends OrderConfig {
  entryAprBps: number;
  exitAprBps: number;
  maxAgeSeconds: number;
}

export function fundingPerSecond(perp: PerpMarketSnapshot, side: Side): bigint | null {
  const { fundingRate, fundingMin, notional } = perp;
  if (fundingRate === 0n) return null;
  const payer = fundingRate > 0n ? "long" : "short";
  const abs = fundingRate > 0n ? fundingRate : -fundingRate;
  const rate = abs > fundingMin ? abs : fundingMin;
  if (payer === side) return -rate;
  if (notional[side] <= 0n) return null;
  return rate * notional[payer] / notional[side];
}

export function carryPerSecond(perp: PerpMarketSnapshot, added: SidePair<bigint>) {
  function quote(side: Side, opposite: Side) {
    const funding = fundingPerSecond(perp, side);
    const borrow = perp.tokens[side] + added[side] < perp.tokens[opposite] ? 0n : null;
    const net = funding === null || borrow === null ? null : funding - borrow;
    return { funding, borrow, net };
  }
  return { long: quote("long", "short"), short: quote("short", "long") };
}

function aprBps(rate: bigint) {
  return Number(rate * 31_536_000n) / 1e14;
}

export function createCarryStrategy(options: Partial<CarryConfig> & Pick<OrderConfig, "market">): Strategy<null> {
  const config = { ...DEFAULT_ORDER, entryAprBps: 1000, exitAprBps: 300, maxAgeSeconds: 30, ...options };
  return {
    id: parseStrategyId("carry"),
    name: "Funding Carry",
    needs: { spot: false, perp: true },
    init: () => null,
    decide(_, obs, limits) {
      const { perp, tick } = obs;
      const pos = positionFor(obs, config.market);
      const side = pos?.side ?? (perp && perp.fundingRate < 0n ? "long" : "short");
      const { notional } = clampOrderSize(config, limits);
      // Round potential orders up so a fractional token cannot hide a borrowing tie.
      const rates = perp && carryPerSecond(perp, {
        long: pos ? 0n : (notional * PRICE_SCALE + tick.ask - 1n) / tick.ask,
        short: pos ? 0n : (notional * PRICE_SCALE + tick.bid - 1n) / tick.bid,
      });
      const quote = rates?.[side];
      const metrics = quote?.funding == null ? "" : `${side} funding=${aprBps(quote.funding).toFixed(2)}bps APR`;
      const { gate, hold, close, open } = actions(null, obs, config, limits, metrics);
      const gated = gate();
      if (gated) return gated;
      if (!perp || perp.market !== config.market) return hold("missing perp snapshot");
      if (tick.observedAt - perp.observedAt > config.maxAgeSeconds) return hold("stale perp snapshot");
      if (!quote || quote.funding === null) return hold("unknown funding direction or empty receiver OI");
      if (pos && quote.funding < 0n) return close(pos, "funding flipped");
      if (quote.net === null) {
        const reason = "borrowing unknown at this utilization";
        return pos ? close(pos, reason) : hold(reason);
      }
      const netApr = aprBps(quote.net);
      if (pos) {
        return netApr < config.exitAprBps ? close(pos, "low net carry") : hold("receiving carry, borrow=0");
      }
      return netApr >= config.entryAprBps ? open(side, "net carry, borrow=0") : hold("carry below entry, borrow=0");
    },
  };
}
