import { blendPoolName } from "./blend.js";
import type { SerializedDecisionSummary } from "./decision-log.js";
import { parseContractId, parsePrice18, type ContractId, type Decision } from "./domain.js";
import { price18ToDecimal } from "./prices/decimal.js";

export type ExplainableDecision = Decision | SerializedDecisionSummary;

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  return 0n;
}

function formatUsdcHuman(raw: unknown): string {
  const amount = toBigInt(raw);
  const sign = amount < 0n ? "-" : "";
  const abs = amount < 0n ? -amount : amount;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, 2);
  return `${sign}${whole}.${frac} USDC`;
}

function formatPriceHuman(raw: unknown): string {
  const val = toBigInt(raw);
  if (val <= 0n) return "$0.0000";
  return `$${price18ToDecimal(parsePrice18(val), 4)}`;
}

function poolLabel(rawPool: unknown): string {
  if (typeof rawPool !== "string") return "the lending pool";
  try {
    const name = blendPoolName(parseContractId(rawPool) as ContractId);
    return name.includes("…") ? "the lending pool" : `Blend ${name}`;
  } catch {
    return "the lending pool";
  }
}

function describeIntent(intent: Record<string, unknown>): string {
  const kind = String(intent.kind ?? "hold");
  switch (kind) {
    case "hold":
      return "hold without trading";
    case "open": {
      const side = String(intent.side ?? "long");
      const base = `open a ${formatUsdcHuman(intent.notional)} ${side} position with ${formatUsdcHuman(intent.margin)} margin`;
      return intent.fundFrom ? `${base} funded from ${poolLabel(intent.fundFrom)}` : base;
    }
    case "reduce": {
      const side = String(intent.side ?? "long");
      return intent.notional === "all"
        ? `close the entire ${side} position`
        : `reduce the ${side} position by ${formatUsdcHuman(intent.notional)}`;
    }
    case "set-mode":
      return `switch the Mandate to ${String(intent.to ?? "Stopped")} mode`;
    case "supply-idle":
      return `supply ${formatUsdcHuman(intent.amount)} of idle margin to ${poolLabel(intent.pool)}`;
    case "recall-idle":
      return intent.amount === "all"
        ? `recall all idle margin from ${poolLabel(intent.pool)}`
        : `recall ${formatUsdcHuman(intent.amount)} of idle margin from ${poolLabel(intent.pool)}`;
    case "refinance":
      return `refinance the loan to ${poolLabel(intent.toPool)}`;
    default:
      return `perform ${kind}`;
  }
}

function describeVerdict(verdict: Record<string, unknown>): string {
  if (verdict.kind === "allowed") {
    return "Passed all Mandate checks.";
  }
  const by = String(verdict.by ?? "rule");
  const sourceLabel =
    by === "mode"
      ? "Mandate mode"
      : by === "limit"
        ? "Mandate limits"
        : by === "loss"
          ? "loss limits"
          : "on-chain rules";
  return `Blocked by ${sourceLabel} (${String(verdict.reason ?? "rule violation")}).`;
}

function describeOutcome(
  intent: Record<string, unknown>,
  verdict: Record<string, unknown>,
  outcome: Record<string, unknown>,
): string {
  const kind = String(outcome.kind ?? "skipped");
  switch (kind) {
    case "simulated":
      return `Simulated at ${formatPriceHuman(outcome.fillPrice)}.`;
    case "shadow":
      return `Shadow-logged with a hypothetical fill at ${formatPriceHuman(outcome.hypotheticalFill)} (no transaction sent).`;
    case "submitted":
      return outcome.status === "SUCCESS"
        ? "Submitted and confirmed on Stellar Testnet."
        : `Submitted on Stellar Testnet but failed${outcome.error ? ` (${String(outcome.error)})` : ""}.`;
    case "logged":
      return "Logged in shadow mode without sending a transaction.";
    case "skipped":
      if (intent.kind === "hold") return "No transaction needed.";
      return verdict.kind === "blocked" ? "Skipped because the action was blocked." : "Skipped.";
    default:
      return `Outcome: ${kind}.`;
  }
}

export function explainDecision(decision: ExplainableDecision): string {
  const obs = decision.observation;
  const priceStr = formatPriceHuman(obs.tick.price);
  const equityStr = formatUsdcHuman(obs.equity);
  const scenarioTag =
    obs.tick.source === "scenario" && obs.tick.scenario
      ? ` under the "${obs.tick.scenario}" scenario`
      : "";
  const intent = decision.intent as unknown as Record<string, unknown>;
  const verdict = decision.verdict as unknown as Record<string, unknown>;
  const outcome = decision.outcome as unknown as Record<string, unknown>;
  const actionPhrase = describeIntent(intent);
  const lead = `At ${priceStr}${scenarioTag} (${obs.mode} mode, equity ${equityStr}), the agent chose to ${actionPhrase}.`;
  const verdictPart = describeVerdict(verdict);
  const outcomePart = describeOutcome(intent, verdict, outcome);
  return `${lead} ${verdictPart} ${outcomePart}`;
}
