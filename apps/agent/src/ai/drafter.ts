import {
  STRATEGIES,
  parseBps,
  parseTokenAmount,
  type StrategyKind,
  type TokenAmount,
} from "@redline/core";
import { z } from "zod";
import type { LimitsForm } from "../types.js";
import { sanitizeForModel } from "./sanitize.js";
import {
  DraftValidationError,
  type MandateDraftResult,
  type ObjectModel,
} from "./types.js";
import { validateLimitsForm } from "./validate-limits.js";

export const MAX_DRAFT_PROMPT_CHARS = 2_000;
const DRAFT_TIMEOUT_MS = 90_000;

const DraftOutputSchema = z.object({
  strategyKind: z.enum(["trend", "breakout", "carry", "basis", "hedge"]).nullable(),
  depositUsdc: z.number().nullable(),
  maxOrderUsdc: z.number().nullable(),
  maxPositionUsdc: z.number().nullable(),
  maxLeverageX: z.number().nullable(),
  expiresInLedgers: z.number().int().nullable(),
  heartbeatLedgers: z.number().int().nullable(),
  unwindBountyUsdc: z.number().nullable(),
  maxDailyLossUsdc: z.number().nullable(),
  maxDrawdownPct: z.number().nullable(),
  includeLending: z.boolean().nullable(),
  includeRefinancer: z.boolean().nullable(),
  notes: z.array(z.string()),
});

type RawDraftOutput = z.infer<typeof DraftOutputSchema>;

interface StrategyDefaults {
  readonly depositUsdc: number;
  readonly maxOrderUsdc: number;
  readonly maxPositionUsdc: number;
  readonly maxLeverageX: number;
  readonly expiresInLedgers: number;
  readonly heartbeatLedgers: number;
  readonly unwindBountyUsdc: number;
  readonly maxDailyLossUsdc: number;
  readonly maxDrawdownPct: number;
}

const BASE_DEFAULTS: StrategyDefaults = {
  depositUsdc: 20,
  maxOrderUsdc: 10,
  maxPositionUsdc: 20,
  maxLeverageX: 5,
  expiresInLedgers: 17_280,
  heartbeatLedgers: 12,
  unwindBountyUsdc: 0.1,
  maxDailyLossUsdc: 0.5,
  maxDrawdownPct: 2.5,
};

const STRATEGY_DEFAULTS: Readonly<Record<StrategyKind, StrategyDefaults>> = {
  trend: BASE_DEFAULTS,
  breakout: BASE_DEFAULTS,
  carry: BASE_DEFAULTS,
  basis: BASE_DEFAULTS,
  hedge: {
    ...BASE_DEFAULTS,
    maxOrderUsdc: 100,
    maxPositionUsdc: 100,
    maxDailyLossUsdc: 25,
    maxDrawdownPct: 25,
  },
};

const DRAFT_SYSTEM_PROMPT = [
  "You draft Mandate Limits for Redline, an autonomous perps agent on Stellar.",
  "Convert the Owner's plain-English request into structured Limits in human units (USDC, leverage multiplier, percentages, ledgers).",
  "Available strategies:",
  ...Object.values(STRATEGIES).map((s) => `- ${s.id}: ${s.name} — ${s.description}`),
  "Rules:",
  "- Return null for any field the Owner did not specify. Never invent values for unspecified fields; the server fills defaults.",
  "- Units: 1 ledger is ~5 seconds (12 ledgers ~ 1 minute, 720 ledgers ~ 1 hour, 17280 ledgers ~ 1 day).",
  "- Limits constraints: maxOrderUsdc > 0, maxPositionUsdc >= maxOrderUsdc, 0 < maxLeverageX <= 50, expiresInLedgers >= 20, heartbeatLedgers >= 3, unwindBountyUsdc >= 0, maxDailyLossUsdc > 0, 0 < maxDrawdownPct <= 100, depositUsdc >= 0.",
  "- Never include any blockchain address, contract ID, public key, or transaction hash.",
  "- Put short caveats or assumptions in `notes` (empty array if none).",
].join("\n");

function usdcNumberToStroops(val: number, field: string, errors: string[]): TokenAmount {
  if (!Number.isFinite(val)) {
    errors.push(`${field} must be a finite number`);
    return parseTokenAmount(0n);
  }
  const scaled = Math.round(val * 1e7);
  if (!Number.isSafeInteger(scaled)) {
    errors.push(`${field} is out of safe range`);
    return parseTokenAmount(0n);
  }
  return parseTokenAmount(BigInt(scaled));
}

function materializeDraft(
  raw: RawDraftOutput,
  isLiveMode: boolean,
): {
  strategyKind: StrategyKind;
  limits: LimitsForm;
  deposit: TokenAmount;
  defaulted: string[];
  notes: string[];
  errors: string[];
} {
  const defaulted: string[] = [];
  const errors: string[] = [];

  let strategyKind: StrategyKind;
  if (raw.strategyKind === null) {
    strategyKind = "trend";
    defaulted.push("strategyKind");
  } else {
    strategyKind = raw.strategyKind;
  }

  const defaults = STRATEGY_DEFAULTS[strategyKind];

  const pickNumber = (value: number | null, fallback: number, name: string): number => {
    if (value === null) {
      defaulted.push(name);
      return fallback;
    }
    return value;
  };

  const depositVal = pickNumber(raw.depositUsdc, defaults.depositUsdc, "deposit");
  const maxOrderVal = pickNumber(raw.maxOrderUsdc, defaults.maxOrderUsdc, "maxOrderNotional");
  const maxPositionVal = pickNumber(
    raw.maxPositionUsdc,
    raw.maxOrderUsdc !== null && raw.maxOrderUsdc > defaults.maxPositionUsdc
      ? raw.maxOrderUsdc
      : defaults.maxPositionUsdc,
    "maxPositionNotional",
  );
  const maxLeverageVal = pickNumber(raw.maxLeverageX, defaults.maxLeverageX, "maxLeverageBps");
  const expiresVal = pickNumber(raw.expiresInLedgers, defaults.expiresInLedgers, "expiresInLedgers");
  const heartbeatVal = pickNumber(raw.heartbeatLedgers, defaults.heartbeatLedgers, "heartbeatLedgers");
  const bountyVal = pickNumber(raw.unwindBountyUsdc, defaults.unwindBountyUsdc, "unwindBounty");
  const dailyLossVal = pickNumber(raw.maxDailyLossUsdc, defaults.maxDailyLossUsdc, "maxDailyLoss");
  const drawdownVal = pickNumber(raw.maxDrawdownPct, defaults.maxDrawdownPct, "maxDrawdownBps");

  let includeLending: boolean;
  if (raw.includeLending === null) {
    includeLending = isLiveMode;
    defaulted.push("includeLending");
  } else {
    includeLending = raw.includeLending;
  }

  let includeRefinancer: boolean;
  if (raw.includeRefinancer === null) {
    includeRefinancer = includeLending && isLiveMode;
    defaulted.push("includeRefinancer");
  } else {
    includeRefinancer = includeLending && raw.includeRefinancer;
  }

  const deposit = usdcNumberToStroops(depositVal, "deposit", errors);
  if (deposit < 0n) {
    errors.push("deposit cannot be negative");
  }

  const maxOrderNotional = usdcNumberToStroops(maxOrderVal, "maxOrderNotional", errors);
  const maxPositionNotional = usdcNumberToStroops(maxPositionVal, "maxPositionNotional", errors);
  const unwindBounty = usdcNumberToStroops(bountyVal, "unwindBounty", errors);
  const maxDailyLoss = usdcNumberToStroops(dailyLossVal, "maxDailyLoss", errors);

  const leverageBpsRaw = Number.isFinite(maxLeverageVal) ? Math.round(maxLeverageVal * 10_000) : -1;
  const drawdownBpsRaw = Number.isFinite(drawdownVal) ? Math.round(drawdownVal * 100) : -1;

  if (leverageBpsRaw < 0 || leverageBpsRaw > 0xffff_ffff) {
    errors.push("maxLeverageBps must be between 1 and 500000 (up to 50x)");
  }
  if (drawdownBpsRaw < 0 || drawdownBpsRaw > 0xffff_ffff) {
    errors.push("maxDrawdownBps must be between 1 and 10000 (0.01% to 100%)");
  }

  const limits: LimitsForm = {
    maxOrderNotional,
    maxPositionNotional,
    maxLeverageBps: parseBps(Math.max(0, Math.min(0xffff_ffff, leverageBpsRaw))),
    expiresInLedgers: expiresVal,
    heartbeatLedgers: heartbeatVal,
    unwindBounty,
    maxDailyLoss,
    maxDrawdownBps: parseBps(Math.max(0, Math.min(0xffff_ffff, drawdownBpsRaw))),
    includeLending,
    includeRefinancer,
  };

  const validation = validateLimitsForm(limits);
  for (const e of validation.errors) {
    if (!errors.includes(e)) errors.push(e);
  }

  return {
    strategyKind,
    limits,
    deposit,
    defaulted,
    notes: raw.notes.map((n) => n.trim()).filter((n) => n.length > 0),
    errors,
  };
}

export async function draftMandate(
  model: ObjectModel,
  prompt: string,
  opts: { readonly isLiveMode: boolean; readonly signal?: AbortSignal },
): Promise<MandateDraftResult> {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) {
    throw new DraftValidationError("Prompt cannot be empty", ["Prompt cannot be empty"]);
  }
  if (trimmed.length > MAX_DRAFT_PROMPT_CHARS) {
    throw new DraftValidationError(
      `Prompt exceeds ${MAX_DRAFT_PROMPT_CHARS} character limit`,
      [`Prompt must be at most ${MAX_DRAFT_PROMPT_CHARS} characters`],
    );
  }

  // Two model calls at most: the draft and one repair.
  const signal = opts.signal ?? AbortSignal.timeout(DRAFT_TIMEOUT_MS);
  const request = sanitizeForModel(trimmed);
  const firstRaw = await model.generate({
    system: DRAFT_SYSTEM_PROMPT,
    prompt: request,
    schema: DraftOutputSchema,
    schemaName: "mandate_draft",
    effort: "medium",
    signal,
  });

  const first = materializeDraft(firstRaw, opts.isLiveMode);
  if (first.errors.length === 0) {
    return {
      strategyKind: first.strategyKind,
      limits: first.limits,
      deposit: first.deposit,
      defaulted: first.defaulted,
      notes: first.notes,
      provider: model.provider,
      model: model.model,
    };
  }

  // One repair attempt with the validation errors before failing with 422.
  const repairPrompt = [
    `Original Owner request:\n${request}`,
    `Previous draft JSON:\n${JSON.stringify(firstRaw)}`,
    `Validation errors to fix:\n${first.errors.map((e) => `- ${e}`).join("\n")}`,
    "Return a corrected draft that fixes every error while keeping unspecified fields null.",
  ].join("\n\n");

  const repairedRaw = await model.generate({
    system: DRAFT_SYSTEM_PROMPT,
    prompt: repairPrompt,
    schema: DraftOutputSchema,
    schemaName: "mandate_draft",
    effort: "medium",
    signal,
  });

  const repaired = materializeDraft(repairedRaw, opts.isLiveMode);
  if (repaired.errors.length > 0) {
    throw new DraftValidationError(
      `Draft failed validation after repair: ${repaired.errors.join("; ")}`,
      repaired.errors,
    );
  }

  return {
    strategyKind: repaired.strategyKind,
    limits: repaired.limits,
    deposit: repaired.deposit,
    defaulted: repaired.defaulted,
    notes: repaired.notes,
    provider: model.provider,
    model: model.model,
  };
}
