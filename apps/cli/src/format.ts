import {
  price18ToDecimal,
  txExplorerUrl,
  type Decision,
  type HeartbeatRecord,
  type Intent,
  type Outcome,
  type TokenAmount,
  type Verdict,
} from "@redline/core";

export function formatUsdc(amount: TokenAmount | bigint, decimals = 4): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole}.${frac} USDC`;
}

export function formatIntent(intent: Intent): string {
  switch (intent.kind) {
    case "hold":
      return "hold";
    case "open":
      return `${intent.fundFrom ? "open_funded" : "open"}(${intent.side} notional=${formatUsdc(intent.notional, 2)} margin=${formatUsdc(intent.margin, 2)})`;
    case "reduce":
      return `reduce(${intent.side} notional=${intent.notional === "all" ? "all" : formatUsdc(intent.notional, 2)})`;
    case "set-mode":
      return `set-mode(${intent.to})`;
    case "supply-idle":
      return `supply-idle(${formatUsdc(intent.amount, 2)})`;
    case "recall-idle":
      return `recall-idle(${intent.amount === "all" ? "all" : formatUsdc(intent.amount, 2)})`;
    case "refinance":
      return `refinance(${intent.toPool.slice(0, 6)}…)`;
  }
}

export function formatVerdict(verdict: Verdict): string {
  if (verdict.kind === "allowed") return "allowed";
  return `blocked(${verdict.by}: ${verdict.reason})`;
}

export function formatOutcome(outcome: Outcome): string {
  switch (outcome.kind) {
    case "skipped":
      return "skipped";
    case "logged":
      return "logged";
    case "shadow":
      return `shadow@${price18ToDecimal(outcome.hypotheticalFill, 5)}`;
    case "simulated":
      return `simulated@${price18ToDecimal(outcome.fillPrice, 5)}`;
    case "submitted":
      return `${outcome.status} ${txExplorerUrl(outcome.txHash)}${outcome.error ? ` (${outcome.error})` : ""}`;
  }
}

export function formatDecisionLine(d: Decision): string {
  const tick = d.observation.tick;
  const srcTag = tick.source === "scenario" ? `scenario:${tick.scenario}` : tick.source;
  const px = price18ToDecimal(tick.price, 5);
  const eq = formatUsdc(d.observation.equity, 2);
  const parts = [
    `[${d.id}]`,
    `mode=${d.observation.mode}`,
    `px=$${px}(${srcTag})`,
    `eq=${eq}`,
    `intent=${formatIntent(d.intent)}`,
    `verdict=${formatVerdict(d.verdict)}`,
    `outcome=${formatOutcome(d.outcome)}`,
    d.rationale,
  ];
  return parts.join(" | ");
}

export function formatHeartbeatLine(rec: HeartbeatRecord): string {
  const link = rec.txHash ? ` ${txExplorerUrl(rec.txHash)}` : "";
  const err = rec.error ? ` (${rec.error})` : "";
  return `[heartbeat] status=${rec.status} ledger=${rec.ledger ?? "n/a"}${link}${err}`;
}
