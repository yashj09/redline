import type { ContractId, Strategy } from "../domain.js";
import { createBasisStrategy } from "./basis.js";
import { createBreakoutStrategy } from "./breakout.js";
import { createCarryStrategy } from "./carry.js";
import { createHedgeStrategy } from "./hedge.js";
import { createTrendStrategy } from "./trend.js";

export * from "./trend.js";
export * from "./breakout.js";
export * from "./carry.js";
export * from "./basis.js";
export * from "./hedge.js";

function entry<K extends string, C extends { market: ContractId }, S>(
  id: K, name: string, description: string, needs: { spot: boolean; perp: boolean },
  factory: (options: C) => Strategy<S>,
) {
  return {
    id, name, description, needs,
    create: (market: ContractId, overrides?: Omit<C, "market">): Strategy<unknown> =>
      factory({ ...overrides, market } as C),
  };
}

export const STRATEGIES = {
  trend: entry("trend", "Trend Follower", "Follow the spread between fast and slow moving averages.",
    { spot: false, perp: false }, createTrendStrategy),
  breakout: entry("breakout", "Volatility Breakout", "Trade a channel break when short-term volatility expands.",
    { spot: false, perp: false }, createBreakoutStrategy),
  carry: entry("carry", "Funding Carry", "Receive funding on the side that avoids borrowing.",
    { spot: false, perp: true }, createCarryStrategy),
  basis: entry("basis", "SDEX Basis", "Trade a wide gap between the mark and SDEX spot.",
    { spot: true, perp: false }, createBasisStrategy),
  hedge: entry("hedge", "Loan Protection", "Short collateral delta when Blend loan health drops below trigger.",
    { spot: false, perp: false }, createHedgeStrategy),
};
export type StrategyKind = keyof typeof STRATEGIES;

export function parseStrategyKind(value: unknown): StrategyKind {
  if (typeof value !== "string" || !Object.hasOwn(STRATEGIES, value)) {
    throw new TypeError(`Strategy must be one of ${Object.keys(STRATEGIES).join(", ")}`);
  }
  return value as StrategyKind;
}
