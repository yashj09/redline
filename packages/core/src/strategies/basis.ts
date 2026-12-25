import { parseStrategyId, type Strategy } from "../domain.js";
import { actions, DEFAULT_ORDER, type OrderConfig } from "./common.js";

export interface BasisConfig extends OrderConfig {
  entryBps: number;
  exitBps: number;
  maxAgeSeconds: number;
}

export function createBasisStrategy(options: Partial<BasisConfig> & Pick<OrderConfig, "market">): Strategy<null> {
  const config = { ...DEFAULT_ORDER, entryBps: 40, exitBps: 8, maxAgeSeconds: 30, ...options };
  return {
    id: parseStrategyId("basis"),
    name: "SDEX Basis",
    needs: { spot: true, perp: false },
    init: () => null,
    decide(_, obs, limits) {
      const { tick, spot } = obs;
      const mid = spot && (spot.bid + spot.ask) / 2n;
      const basis = mid ? Number((tick.price - mid) * 10_000n) / Number(mid) : null;
      const metrics = basis === null ? "" : `basis=${basis.toFixed(2)}bps vs SDEX`;
      const { gate, position, close, hold, open } = actions(null, obs, config, limits, metrics);
      const gated = gate();
      if (gated) return gated;
      if (!spot || spot.venue !== "sdex" || basis === null) return hold("missing SDEX spot");
      if (tick.observedAt - spot.observedAt > config.maxAgeSeconds) return hold("stale SDEX spot");
      if (position) {
        if (Math.abs(basis) <= config.exitBps) return close(position, "basis converged");
        if (position.side === "long" ? basis > 0 : basis < 0) return close(position, "basis reversed");
        return hold("waiting for convergence");
      }
      if (basis >= config.entryBps) return open("short", "rich perp");
      if (basis <= -config.entryBps) return open("long", "cheap perp");
      return hold("inside entry band");
    },
  };
}
