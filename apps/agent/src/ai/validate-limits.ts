import type { LimitsForm } from "../types.js";

export interface LimitsValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

// Single source of truth for LimitsForm validation, shared by both the AI drafter and the deploy action.
export function validateLimitsForm(form: LimitsForm): LimitsValidationResult {
  const errors: string[] = [];

  if (form.maxOrderNotional <= 0n) {
    errors.push("maxOrderNotional must be greater than 0");
  }
  if (form.maxPositionNotional <= 0n) {
    errors.push("maxPositionNotional must be greater than 0");
  }
  if (form.maxOrderNotional > 0n && form.maxPositionNotional > 0n && form.maxOrderNotional > form.maxPositionNotional) {
    errors.push("maxOrderNotional cannot exceed maxPositionNotional");
  }
  if (!Number.isSafeInteger(form.maxLeverageBps) || form.maxLeverageBps <= 0 || form.maxLeverageBps > 500_000) {
    errors.push("maxLeverageBps must be between 1 and 500000 (up to 50x)");
  }
  if (form.expiresAtLedger !== undefined) {
    if (!Number.isSafeInteger(form.expiresAtLedger) || form.expiresAtLedger <= 0) {
      errors.push("expiresAtLedger must be a positive ledger sequence");
    }
  } else {
    const horizon = form.expiresInLedgers;
    if (horizon === undefined || !Number.isSafeInteger(horizon) || horizon < 20) {
      errors.push("expiresInLedgers must be at least 20 ledgers");
    }
  }
  if (!Number.isSafeInteger(form.heartbeatLedgers) || form.heartbeatLedgers < 3) {
    errors.push("heartbeatLedgers must be at least 3 ledgers");
  }
  if (form.unwindBounty < 0n) {
    errors.push("unwindBounty cannot be negative");
  }
  if (form.maxDailyLoss <= 0n) {
    errors.push("maxDailyLoss must be greater than 0");
  }
  if (!Number.isSafeInteger(form.maxDrawdownBps) || form.maxDrawdownBps <= 0 || form.maxDrawdownBps > 10_000) {
    errors.push("maxDrawdownBps must be between 1 and 10000 (0.01% to 100%)");
  }

  return { valid: errors.length === 0, errors };
}
