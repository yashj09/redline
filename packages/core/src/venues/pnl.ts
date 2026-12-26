import {
  parseTokenAmount,
  type IdleSupply,
  type Lifecycle,
  type LoanSnapshot,
  type PositionView,
  type Price18,
  type PriceTick,
  type TokenAmount,
} from "../domain.js";
import { PRICE_SCALE } from "../prices/decimal.js";
import { ZENEX_DEFAULT_EXEC_FEE } from "./zenex.js";

export interface EquityLendingInput {
  readonly idleSupplies?: readonly IdleSupply[];
  readonly loan?: LoanSnapshot | null;
}

export function positionExitPrice(pos: PositionView, tick: PriceTick): Price18 {
  return pos.side === "long" ? tick.bid : tick.ask;
}

export function unrealizedPnl(pos: PositionView, tick: PriceTick): bigint {
  if (pos.notional <= 0n || pos.entryPrice <= 0n) return 0n;
  const exitPrice = positionExitPrice(pos, tick);
  const delta = pos.side === "long" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
  return (pos.notional * delta) / pos.entryPrice;
}

/**
 * What `withdraw` in contracts/mandate/src/lib.rs would pay out now. Margin and lent money are not cash, and each
 * open position keeps one execution fee back so that it can still be closed.
 */
export function withdrawableNow(
  lifecycle: Lifecycle,
  cash: TokenAmount,
  positions: readonly PositionView[],
  execFee: TokenAmount = ZENEX_DEFAULT_EXEC_FEE,
): TokenAmount {
  const available = cash - BigInt(positions.length) * execFee;
  return parseTokenAmount(lifecycle === "Unwound" || available < 0n ? 0n : available);
}

export function computeEquity(
  idleBalance: TokenAmount,
  positions: readonly PositionView[],
  tick: PriceTick,
  lending?: EquityLendingInput,
): TokenAmount {
  let total: bigint = idleBalance;
  if (lending?.idleSupplies) {
    for (const supply of lending.idleSupplies) {
      total += supply.amount;
    }
  }
  for (const pos of positions) {
    total += pos.margin + unrealizedPnl(pos, tick);
  }
  if (lending?.loan) {
    total += (lending.loan.collateralAmount * tick.price) / PRICE_SCALE - lending.loan.debt;
  }
  return parseTokenAmount(total);
}
