import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ContractId, Decision } from "./domain.js";
import type { SignedReportRecord } from "./venues/zenex.js";

export function stringifyWithBigInt(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (_key, v) => (typeof v === "bigint" ? v.toString() : v),
    space,
  );
}

export function defaultAgentDir(repoRoot: string, mandateId: ContractId): string {
  return resolve(repoRoot, ".local", "agent", mandateId);
}

export function defaultDecisionsPath(repoRoot: string, mandateId: ContractId): string {
  return resolve(defaultAgentDir(repoRoot, mandateId), "decisions.jsonl");
}

export function defaultLatestReportPath(decisionsFilePath: string): string {
  return resolve(dirname(decisionsFilePath), "latest-report.json");
}

export function defaultHeartbeatsPath(decisionsFilePath: string): string {
  return resolve(dirname(decisionsFilePath), "heartbeats.jsonl");
}

export function defaultRiskStatePath(decisionsFilePath: string): string {
  return resolve(dirname(decisionsFilePath), "risk-state.json");
}

export interface DecisionSink {
  append(decision: Decision): void;
  saveLatestReport?(record: SignedReportRecord): void;
}

export class InMemoryDecisionSink implements DecisionSink {
  readonly records: Decision[] = [];
  latestReport: SignedReportRecord | null = null;

  append(decision: Decision): void {
    this.records.push(decision);
  }

  saveLatestReport(record: SignedReportRecord): void {
    this.latestReport = record;
  }
}

export class JsonlDecisionSink implements DecisionSink {
  readonly filePath: string;
  readonly latestReportPath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.latestReportPath = defaultLatestReportPath(filePath);
    mkdirSync(dirname(filePath), { recursive: true });
  }

  append(decision: Decision): void {
    appendFileSync(this.filePath, `${stringifyWithBigInt(decision)}\n`, "utf8");
  }

  saveLatestReport(record: SignedReportRecord): void {
    mkdirSync(dirname(this.latestReportPath), { recursive: true });
    writeFileSync(this.latestReportPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  }
}

export interface SerializedDecisionSummary {
  readonly id: string;
  readonly at: number;
  readonly mandate?: string;
  readonly strategy?: string;
  readonly runMode: string;
  readonly intent: Record<string, unknown>;
  readonly rationale: string;
  readonly verdict: Record<string, unknown>;
  readonly outcome: Record<string, unknown>;
  readonly observation: {
    readonly mode: string;
    readonly equity: string;
    readonly tick: {
      readonly price: string;
      readonly source: string;
      readonly scenario?: string;
    };
  };
}

/** Oldest first. With `acted`, looks past every hold, so a quiet day does not hide its trades. */
export function readRecentDecisions(
  filePath: string,
  limit = 10,
  acted = false,
): SerializedDecisionSummary[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/);
  const found: SerializedDecisionSummary[] = [];
  for (let i = lines.length - 1; i >= 0 && found.length < limit; i -= 1) {
    const decision = JSON.parse(lines[i]!) as SerializedDecisionSummary;
    if (!acted || decision.intent.kind !== "hold") found.push(decision);
  }
  return found.reverse();
}

export function readLatestSignedReport(decisionsOrReportPath: string): SignedReportRecord | null {
  const path = decisionsOrReportPath.endsWith(".json")
    ? decisionsOrReportPath
    : defaultLatestReportPath(decisionsOrReportPath);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as SignedReportRecord;
  } catch {
    return null;
  }
}
