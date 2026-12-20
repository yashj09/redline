import {
  parseTokenAmount,
  type PositionView,
  type Price18,
  type PriceTick,
  type TokenAmount,
} from "../domain.js";

export function positionExitPrice(pos: PositionView, tick: PriceTick): Price18 {
  return pos.side === "long" ? tick.bid : tick.ask;
}

export function unrealizedPnl(pos: PositionView, tick: PriceTick): bigint {
  if (pos.notional <= 0n || pos.entryPrice <= 0n) return 0n;
  const exitPrice = positionExitPrice(pos, tick);
  const delta = pos.side === "long" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
  return (pos.notional * delta) / pos.entryPrice;
}

export function computeEquity(
  idleBalance: TokenAmount,
  positions: readonly PositionView[],
  tick: PriceTick,
): TokenAmount {
  let total: bigint = idleBalance;
  for (const pos of positions) {
    total += pos.margin + unrealizedPnl(pos, tick);
  }
  return parseTokenAmount(total);
}
