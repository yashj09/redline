import {
  explainDecision,
  parsePrice18,
  price18ToDecimal,
  type ContractId,
  type Decision,
  type ExplainableDecision,
} from "@redline/core";
import { z } from "zod";
import type { ObjectModel } from "./types.js";

export interface Explanation {
  readonly text: string;
  readonly source: "template" | "ai";
}

const ExplanationOutputSchema = z.object({
  explanation: z.string().min(1),
});

const STELLAR_KEY_OR_ADDR_RE = /\b[GCS][A-Z2-7]{55}\b/g;
const HEX_64_RE = /\b[0-9a-f]{64}\b/gi;
const SHORT_ADDR_RE = /\b[GCS][A-Z2-7]{3,}[.…]{1,3}[A-Z2-7]{3,}\b/g;

export function sanitizeForModel(text: string): string {
  return text
    .replace(STELLAR_KEY_OR_ADDR_RE, "[venue]")
    .replace(SHORT_ADDR_RE, "[venue]")
    .replace(HEX_64_RE, "[tx]");
}

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

function fmtUsdc(raw: unknown): string {
  const amount = toBigInt(raw);
  const sign = amount < 0n ? "-" : "";
  const abs = amount < 0n ? -amount : amount;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, 2);
  return `${sign}${whole}.${frac} USDC`;
}

const EXPLAIN_SYSTEM_PROMPT = [
  "You rewrite an autonomous trading agent's Decision into 1-2 clear, plain-English sentences for the Mandate Owner.",
  "Use only the facts provided. Do not invent prices, amounts, or reasons.",
  "Describe what the agent saw, what it chose, whether Mandate Limits allowed or blocked it, and the outcome.",
  "Never include any blockchain address, contract ID, key, or transaction hash.",
].join("\n");

export function buildExplanationFactsPrompt(decision: ExplainableDecision, template: string): string {
  const rawPrice = toBigInt(decision.observation.tick.price);
  const priceStr = rawPrice > 0n ? `$${price18ToDecimal(parsePrice18(rawPrice), 4)}` : "$0.0000";
  const equityStr = fmtUsdc(decision.observation.equity);
  const intent = decision.intent as unknown as Record<string, unknown>;
  const verdict = decision.verdict as unknown as Record<string, unknown>;
  const outcome = decision.outcome as unknown as Record<string, unknown>;
  const lines = [
    `Strategy: ${decision.strategy ?? "unknown"}`,
    `Run mode: ${decision.runMode}`,
    `Mandate mode: ${decision.observation.mode}`,
    `Market price: ${priceStr}${decision.observation.tick.scenario ? ` (scenario: ${decision.observation.tick.scenario})` : ""}`,
    `Mandate equity: ${equityStr}`,
    `Intent kind: ${String(intent.kind ?? "hold")}`,
    `Verdict: ${String(verdict.kind ?? "allowed")}${verdict.kind === "blocked" ? ` by ${String(verdict.by ?? "rule")}: ${sanitizeForModel(String(verdict.reason ?? ""))}` : ""}`,
    `Outcome: ${String(outcome.kind ?? "skipped")}${outcome.kind === "submitted" ? ` (${String(outcome.status ?? "")}${outcome.error ? `: ${sanitizeForModel(String(outcome.error))}` : ""})` : ""}`,
    `Raw rationale: ${sanitizeForModel(decision.rationale)}`,
    `Baseline summary: ${sanitizeForModel(template)}`,
  ];
  return lines.join("\n");
}

export async function rewriteDecisionExplanation(
  model: ObjectModel,
  decision: ExplainableDecision,
  opts: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
): Promise<Explanation> {
  const template = explainDecision(decision);
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

  const out = await model.generate({
    system: EXPLAIN_SYSTEM_PROMPT,
    prompt: buildExplanationFactsPrompt(decision, template),
    schema: ExplanationOutputSchema,
    schemaName: "decision_explanation",
    effort: "low",
    signal,
  });

  const cleaned = sanitizeForModel(out.explanation).trim();
  if (!cleaned) {
    return { text: template, source: "template" };
  }
  return { text: cleaned, source: "ai" };
}

export interface ExplanationQueueOptions {
  readonly model: ObjectModel;
  readonly maxWaiting?: number;
  readonly timeoutMs?: number;
  readonly onReady: (
    mandateId: ContractId,
    decisionId: string,
    explanation: Explanation,
  ) => void;
  readonly onError?: (err: unknown, decisionId: string) => void;
}

export class ExplanationQueue {
  private readonly model: ObjectModel;
  private readonly maxWaiting: number;
  private readonly timeoutMs: number;
  private readonly onReady: ExplanationQueueOptions["onReady"];
  private readonly onError?: ExplanationQueueOptions["onError"];
  private readonly waiting: Decision[] = [];
  private processing = false;
  private stopped = false;
  private activeAbort: AbortController | null = null;
  private droppedCount = 0;

  constructor(opts: ExplanationQueueOptions) {
    this.model = opts.model;
    this.maxWaiting = opts.maxWaiting ?? 20;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.onReady = opts.onReady;
    this.onError = opts.onError;
  }

  get waitingCount(): number {
    return this.waiting.length;
  }

  get dropped(): number {
    return this.droppedCount;
  }

  enqueue(decision: Decision): void {
    if (this.stopped) return;
    if (this.waiting.some((d) => d.id === decision.id)) return;
    if (this.waiting.length >= this.maxWaiting) {
      this.waiting.shift();
      this.droppedCount += 1;
    }
    this.waiting.push(decision);
    if (!this.processing) {
      void this.drain();
    }
  }

  stop(): void {
    this.stopped = true;
    this.waiting.length = 0;
    this.activeAbort?.abort();
    this.activeAbort = null;
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (!this.stopped && this.waiting.length > 0) {
        const next = this.waiting.shift()!;
        const abort = new AbortController();
        this.activeAbort = abort;
        try {
          const explanation = await rewriteDecisionExplanation(this.model, next, {
            timeoutMs: this.timeoutMs,
            signal: abort.signal,
          });
          if (!this.stopped && explanation.source === "ai") {
            this.onReady(next.mandate, next.id, explanation);
          }
        } catch (err) {
          if (!this.stopped) {
            this.onError?.(err, next.id);
          }
        } finally {
          if (this.activeAbort === abort) {
            this.activeAbort = null;
          }
        }
      }
    } finally {
      this.processing = false;
    }
  }
}
