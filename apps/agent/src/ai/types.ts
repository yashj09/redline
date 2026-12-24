import type { StrategyKind, TokenAmount } from "@redline/core";
import type { z } from "zod";
import type { LimitsForm } from "../types.js";

export type AiProviderId = "anthropic" | "openai-compatible" | "local";

export interface GenerateObjectRequest<T> {
  readonly system: string;
  readonly prompt: string;
  readonly schema: z.ZodType<T>;
  readonly schemaName: string;
  readonly effort: "low" | "medium";
  readonly signal: AbortSignal;
}

export interface ObjectModel {
  readonly provider: AiProviderId;
  readonly model: string;
  generate<T>(req: GenerateObjectRequest<T>): Promise<T>;
}

export type AiResolution =
  | { readonly kind: "on"; readonly model: ObjectModel }
  | { readonly kind: "off"; readonly reason: string };

export interface ConsoleAiMeta {
  readonly enabled: boolean;
  readonly provider?: AiProviderId;
  readonly model?: string;
  readonly reason?: string;
}

export class AiProviderError extends Error {
  readonly status?: number;
  constructor(message: string, opts?: { status?: number; cause?: unknown }) {
    super(message, opts?.cause ? { cause: opts.cause } : undefined);
    this.name = "AiProviderError";
    this.status = opts?.status;
  }
}

export class DraftValidationError extends Error {
  readonly errors: readonly string[];
  constructor(message: string, errors: readonly string[]) {
    super(message);
    this.name = "DraftValidationError";
    this.errors = errors;
  }
}

export interface MandateDraftResult {
  readonly strategyKind: StrategyKind;
  readonly limits: LimitsForm;
  readonly deposit: TokenAmount;
  readonly defaulted: readonly string[];
  readonly notes: readonly string[];
  readonly provider: AiProviderId;
  readonly model: string;
}
