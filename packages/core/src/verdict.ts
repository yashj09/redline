import {
  MODES,
  canSetMode,
  parseTokenAmount,
  type IdleSupply,
  type Intent,
  type LedgerSeq,
  type LoanSnapshot,
  type Mandate,
  type Observation,
  type TokenAmount,
  type UnixSeconds,
  type Verdict,
} from "./domain.js";
import { hasExecFeeReserveForOpen, requiredExecFeeReserve } from "./risk.js";
import { ZENEX_DEFAULT_EXEC_FEE } from "./venues/zenex.js";

const LEVERAGE_BPS_DENOM = 10_000n;

export interface VerdictContext {
  readonly idleBalance: TokenAmount;
  readonly idleSupplies?: readonly IdleSupply[];
  readonly loan?: LoanSnapshot | null;
  readonly currentLedger?: LedgerSeq;
  readonly ledgerCloseTime?: UnixSeconds;
  readonly execFee?: TokenAmount;
  readonly lossTripped?: boolean;
}

function isPerpVenueAllowed(mandate: Mandate, market: string): boolean {
  return mandate.limits.venues.some((v) => v.kind === "perp" && v.market === market);
}

function isLendingVenueAllowed(mandate: Mandate, pool: string): boolean {
  return mandate.limits.venues.some((v) => v.kind === "lending" && v.pool === pool);
}

function isRefinancerAllowed(mandate: Mandate, receiver: string): boolean {
  return mandate.limits.venues.some((v) => v.kind === "refinancer" && v.receiver === receiver);
}

function suppliedInPool(idleSupplies: readonly IdleSupply[] | undefined, pool: string): bigint {
  return idleSupplies?.find((s) => s.pool === pool)?.amount ?? 0n;
}

export function evaluateVerdict(
  mandate: Mandate,
  obs: Observation,
  intent: Intent,
  ctx: VerdictContext,
): Verdict {
  if (intent.kind === "hold") {
    return { kind: "allowed" };
  }

  const execFee = ctx.execFee ?? ZENEX_DEFAULT_EXEC_FEE;

  if (intent.kind === "set-mode") {
    if (!canSetMode("agent", obs.mode, intent.to, mandate.lifecycle)) {
      return {
        kind: "blocked",
        by: "mode",
        reason: `agent cannot transition mode ${obs.mode} -> ${intent.to} (lifecycle=${mandate.lifecycle})`,
      };
    }
    return { kind: "allowed" };
  }

  if (intent.kind === "recall-idle") {
    if (mandate.lifecycle === "Unwound") {
      return {
        kind: "blocked",
        by: "mode",
        reason: "mandate lifecycle is Unwound, cannot recall idle supply",
      };
    }
    const available = suppliedInPool(ctx.idleSupplies, intent.pool);
    if (available <= 0n) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `pool ${intent.pool} has no idle supply to recall`,
      };
    }
    if (intent.amount !== "all" && intent.amount <= 0n) {
      return {
        kind: "blocked",
        by: "limit",
        reason: "recall amount must be positive",
      };
    }
    return { kind: "allowed" };
  }

  if (mandate.lifecycle !== "Active") {
    return {
      kind: "blocked",
      by: "mode",
      reason: `mandate lifecycle is ${mandate.lifecycle}, not Active`,
    };
  }

  if (intent.kind === "supply-idle") {
    if (obs.mode !== "Normal") {
      return {
        kind: "blocked",
        by: "mode",
        reason: `mode ${obs.mode} forbids supply_idle`,
      };
    }
    if (ctx.currentLedger !== undefined && ctx.currentLedger >= mandate.limits.expiresAtLedger) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `mandate expired at ledger ${mandate.limits.expiresAtLedger} (current=${ctx.currentLedger})`,
      };
    }
    if (!isLendingVenueAllowed(mandate, intent.pool)) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `lending pool ${intent.pool} is not in mandate venue allowlist`,
      };
    }
    if (intent.amount <= 0n || intent.amount > ctx.idleBalance) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `supply amount ${intent.amount} exceeds idle balance ${ctx.idleBalance}`,
      };
    }
    return { kind: "allowed" };
  }

  if (intent.kind === "refinance") {
    if (obs.mode !== "Normal") {
      return {
        kind: "blocked",
        by: "mode",
        reason: `mode ${obs.mode} forbids refinance`,
      };
    }
    if (ctx.currentLedger !== undefined && ctx.currentLedger >= mandate.limits.expiresAtLedger) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `mandate expired at ledger ${mandate.limits.expiresAtLedger} (current=${ctx.currentLedger})`,
      };
    }
    const loan = ctx.loan ?? obs.loan ?? null;
    if (!loan) {
      return {
        kind: "blocked",
        by: "limit",
        reason: "no active loan to refinance",
      };
    }
    if (!isLendingVenueAllowed(mandate, intent.toPool)) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `destination pool ${intent.toPool} is not in mandate venue allowlist`,
      };
    }
    if (!isRefinancerAllowed(mandate, intent.receiver)) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `refinancer ${intent.receiver} is not in mandate venue allowlist`,
      };
    }
    if (intent.toPool === loan.pool) {
      return {
        kind: "blocked",
        by: "limit",
        reason: "destination pool equals current loan pool",
      };
    }
    return { kind: "allowed" };
  }

  if (!isPerpVenueAllowed(mandate, intent.market)) {
    return {
      kind: "blocked",
      by: "limit",
      reason: `market ${intent.market} is not in mandate venue allowlist`,
    };
  }

  if (intent.kind === "open") {
    if (obs.mode !== "Normal") {
      return {
        kind: "blocked",
        by: "mode",
        reason: `mode ${obs.mode} forbids open`,
      };
    }
    if (ctx.lossTripped) {
      return {
        kind: "blocked",
        by: "loss",
        reason: "loss limit tripped; new opens blocked",
      };
    }
    if (ctx.currentLedger !== undefined && ctx.currentLedger >= mandate.limits.expiresAtLedger) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `mandate expired at ledger ${mandate.limits.expiresAtLedger} (current=${ctx.currentLedger})`,
      };
    }
    if (intent.notional <= 0n || intent.margin <= 0n) {
      return {
        kind: "blocked",
        by: "limit",
        reason: "open notional and margin must be positive",
      };
    }
    if (intent.notional > mandate.limits.maxOrderNotional) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `order notional ${intent.notional} exceeds maxOrderNotional ${mandate.limits.maxOrderNotional}`,
      };
    }
    if (intent.notional * LEVERAGE_BPS_DENOM > intent.margin * BigInt(mandate.limits.maxLeverageBps)) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `leverage exceeds maxLeverageBps ${mandate.limits.maxLeverageBps}`,
      };
    }

    const existingSide = obs.positions.find(
      (p) => p.venue.kind === "perp" && p.venue.market === intent.market && p.side === intent.side,
    );
    const postNotional = (existingSide?.notional ?? 0n) + intent.notional;
    if (postNotional > mandate.limits.maxPositionNotional) {
      return {
        kind: "blocked",
        by: "limit",
        reason: `post-open notional ${postNotional} exceeds maxPositionNotional ${mandate.limits.maxPositionNotional}`,
      };
    }

    let availableBalance: TokenAmount = ctx.idleBalance;
    if (intent.fundFrom) {
      const poolSupplied = suppliedInPool(ctx.idleSupplies, intent.fundFrom);
      if (poolSupplied <= 0n) {
        return {
          kind: "blocked",
          by: "limit",
          reason: `fundFrom pool ${intent.fundFrom} has no idle supply`,
        };
      }
      availableBalance = parseTokenAmount(ctx.idleBalance + poolSupplied);
    }

    const postOpenSides = obs.positions.length + (existingSide ? 0 : 1);
    if (!hasExecFeeReserveForOpen(availableBalance, intent.margin, postOpenSides, execFee)) {
      const reserve = requiredExecFeeReserve(postOpenSides, execFee);
      return {
        kind: "blocked",
        by: "limit",
        reason: `insufficient available balance ${availableBalance} for margin ${intent.margin} + exec fee ${execFee} + reserve ${reserve}`,
      };
    }
    return { kind: "allowed" };
  }

  if (MODES.indexOf(obs.mode) > MODES.indexOf("ReduceOnly")) {
    return {
      kind: "blocked",
      by: "mode",
      reason: `mode ${obs.mode} forbids reduce`,
    };
  }
  const existing = obs.positions.find(
    (p) => p.venue.kind === "perp" && p.venue.market === intent.market && p.side === intent.side,
  );
  if (!existing || existing.notional <= 0n) {
    return {
      kind: "blocked",
      by: "limit",
      reason: `no open ${intent.side} position on ${intent.market} to reduce`,
    };
  }
  const effectiveTime = ctx.ledgerCloseTime ?? obs.tick.observedAt;
  if (effectiveTime <= existing.unlocksAt) {
    return {
      kind: "blocked",
      by: "chain",
      reason: `position locked until ${existing.unlocksAt} (now=${effectiveTime})`,
    };
  }
  if (ctx.idleBalance < execFee) {
    return {
      kind: "blocked",
      by: "limit",
      reason: `insufficient idle balance ${ctx.idleBalance} for decrease exec fee ${execFee}`,
    };
  }
  return { kind: "allowed" };
}
