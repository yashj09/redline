import { parseStrategyId, type PerpMarketSnapshot, type Side, type Strategy } from "../domain.js";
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

export function createCarryStrategy(options: Partial<CarryConfig> & Pick<OrderConfig, "market">): Strategy<null> {
  const config = { ...DEFAULT_ORDER, entryAprBps: 1000, exitAprBps: 300, maxAgeSeconds: 30, ...options };
  return {
    id: parseStrategyId("carry"),
    name: "Funding Carry",
    init: () => null,
    decide(_, obs, limits) {
      const { perp, tick } = obs;
      const pos = positionFor(obs, config.market);
      const side = pos?.side ?? (perp && perp.fundingRate < 0n ? "long" : "short");
      const opposite = side === "long" ? "short" : "long";
      const funding = perp && fundingPerSecond(perp, side);
      const aprBps = funding === null ? null : Number(funding * 31_536_000n) / 1e14;
      const metrics = aprBps === null ? "" : `${side} funding=${aprBps.toFixed(2)}bps APR`;
      const { gate, hold, close, open } = actions(null, obs, config, limits, metrics);
      const gated = gate();
      if (gated) return gated;
      if (!perp || perp.market !== config.market) return hold("missing perp snapshot");
      if (tick.observedAt - perp.observedAt > config.maxAgeSeconds) return hold("stale perp snapshot");
      if (aprBps === null) return hold("unknown funding direction or empty receiver OI");
      if (pos && aprBps < 0) return close(pos, "funding flipped");

      // Round exposure up so a fractional token cannot hide a borrowing tie.
      const price = side === "long" ? tick.ask : tick.bid;
      const order = clampOrderSize(config, limits);
      const added = pos ? 0n : (order.notional * PRICE_SCALE + price - 1n) / price;
      if (perp.tokens[side] + added >= perp.tokens[opposite]) {
        return hold("borrowing unknown at this utilization");
      }
      if (pos) {
        return aprBps < config.exitAprBps ? close(pos, "low net carry") : hold("receiving carry, borrow=0");
      }
      return aprBps >= config.entryAprBps ? open(side, "net carry, borrow=0") : hold("carry below entry, borrow=0");
    },
  };
}
