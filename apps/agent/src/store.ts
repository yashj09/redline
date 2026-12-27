import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import {
  defaultAgentDir,
  parseBps,
  parseContractId,
  parseStrategyId,
  parseStrategyKind,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  stringifyWithBigInt,
  type ContractId,
  type RunMode,
} from "@redline/core";
import { Keypair } from "@stellar/stellar-sdk";
import type { Explanation } from "./ai/explanations.js";
import type { MandateConfigRecord, TxRecord } from "./types.js";

export interface StoredKeypairFile {
  readonly publicKey: string;
  readonly secret: string;
  readonly createdAt: number;
}

export function loadKeypairFile(filePath: string): Keypair | null {
  if (!existsSync(filePath)) return null;
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<StoredKeypairFile>;
  if (!parsed.secret) return null;
  return Keypair.fromSecret(parsed.secret);
}

export function saveKeypairFile(filePath: string, kp: Keypair): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload: StoredKeypairFile = {
    publicKey: kp.publicKey(),
    secret: kp.secret(),
    createdAt: Math.floor(Date.now() / 1000),
  };
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

export const demoOwnerPath = (repoRoot: string): string => resolve(repoRoot, ".local", "demo-owner.json");

/** Keeps the last key under its own address, because a Mandate this process could not read may still belong to it. */
export function saveDemoOwner(repoRoot: string, kp: Keypair): void {
  const path = demoOwnerPath(repoRoot);
  const last = loadKeypairFile(path);
  if (last) saveKeypairFile(resolve(repoRoot, ".local", `demo-owner-${last.publicKey()}.json`), last);
  saveKeypairFile(path, kp);
}

export function mandateConfigPath(repoRoot: string, mandateId: ContractId): string {
  return resolve(defaultAgentDir(repoRoot, mandateId), "config.json");
}

export function mandateTxsPath(repoRoot: string, mandateId: ContractId): string {
  return resolve(defaultAgentDir(repoRoot, mandateId), "txs.jsonl");
}

export function mandateExplanationsPath(repoRoot: string, mandateId: ContractId): string {
  return resolve(defaultAgentDir(repoRoot, mandateId), "explanations.jsonl");
}

export function appendMandateExplanation(
  repoRoot: string,
  mandateId: ContractId,
  decisionId: string,
  explanation: Explanation,
): void {
  const path = mandateExplanationsPath(repoRoot, mandateId);
  mkdirSync(dirname(path), { recursive: true });
  const record = {
    decisionId,
    text: explanation.text,
    source: explanation.source,
    at: Math.floor(Date.now() / 1000),
  };
  appendFileSync(path, `${JSON.stringify(record)}\n`, "utf8");
}

export function readMandateExplanations(
  repoRoot: string,
  mandateId: ContractId,
): Map<string, Explanation> {
  const out = new Map<string, Explanation>();
  const path = mandateExplanationsPath(repoRoot, mandateId);
  if (!existsSync(path)) return out;
  const raw = readFileSync(path, "utf8").trim();
  if (!raw) return out;
  for (const line of raw.split(/\r?\n/)) {
    try {
      const parsed = JSON.parse(line) as {
        decisionId?: string;
        text?: string;
        source?: string;
      };
      if (
        typeof parsed.decisionId === "string" &&
        typeof parsed.text === "string" &&
        (parsed.source === "template" || parsed.source === "ai")
      ) {
        out.set(parsed.decisionId, { text: parsed.text, source: parsed.source });
      }
    } catch {
      // Ignore corrupt line
    }
  }
  return out;
}

export function saveMandateConfig(repoRoot: string, record: MandateConfigRecord): void {
  const path = mandateConfigPath(repoRoot, record.mandateId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${stringifyWithBigInt(record, 2)}\n`, "utf8");
}

interface RawMandateConfig {
  mandateId: string;
  strategy: string;
  strategyKind?: string;
  runMode: RunMode;
  lossLimits: { maxDailyLoss: string; maxDrawdownBps: number };
  createdAt: number;
  armedAtEquity: string | null;
  earlierPnl?: string;
  totalIsWhole?: boolean;
}

export function loadMandateConfig(repoRoot: string, mandateId: ContractId): MandateConfigRecord | null {
  const path = mandateConfigPath(repoRoot, mandateId);
  if (!existsSync(path)) return null;
  const raw = JSON.parse(readFileSync(path, "utf8")) as RawMandateConfig;
  return {
    mandateId: parseContractId(raw.mandateId),
    strategy: parseStrategyId(raw.strategy),
    strategyKind: parseStrategyKind(raw.strategyKind ?? "trend"),
    runMode: raw.runMode,
    lossLimits: {
      maxDailyLoss: parseTokenAmount(raw.lossLimits.maxDailyLoss),
      maxDrawdownBps: parseBps(raw.lossLimits.maxDrawdownBps),
    },
    createdAt: parseUnixSeconds(raw.createdAt),
    armedAtEquity: raw.armedAtEquity !== null ? parseTokenAmount(raw.armedAtEquity) : null,
    earlierPnl: parseTokenAmount(raw.earlierPnl ?? "0"),
    totalIsWhole: raw.totalIsWhole ?? (raw.earlierPnl !== undefined || raw.armedAtEquity === null),
  };
}

export function listStoredMandateConfigs(
  repoRoot: string,
  runMode: RunMode,
): MandateConfigRecord[] {
  const baseDir = resolve(repoRoot, ".local", "agent");
  if (!existsSync(baseDir)) return [];
  const results: MandateConfigRecord[] = [];
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const configPath = resolve(baseDir, entry.name, "config.json");
    if (!existsSync(configPath)) continue;
    try {
      const config = loadMandateConfig(repoRoot, parseContractId(entry.name));
      if (config?.runMode === runMode) results.push(config);
    } catch {
      // Skip malformed local config directories.
    }
  }
  return results.sort((a, b) => a.createdAt - b.createdAt);
}

export function appendMandateTx(repoRoot: string, tx: TxRecord): void {
  if (!tx.mandateId) return;
  const path = mandateTxsPath(repoRoot, tx.mandateId);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${stringifyWithBigInt(tx)}\n`, "utf8");
}

/** Older logs also hold every Heartbeat. */
const isHeartbeat = (line: string): boolean => line.includes('"label":"heartbeat"');

export function readMandateTxs(repoRoot: string, mandateId: ContractId, limit = 100): TxRecord[] {
  const path = mandateTxsPath(repoRoot, mandateId);
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, "utf8").trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/).filter((line) => !isHeartbeat(line));
  const out: TxRecord[] = [];
  for (const line of lines.slice(Math.max(0, lines.length - limit))) {
    try {
      const parsed = JSON.parse(line) as {
        at: number;
        mandateId?: string;
        label: string;
        hash: string;
        status: "SUCCESS" | "FAILED";
        error?: string;
        explorerUrl: string | null;
      };
      out.push({
        at: parseUnixSeconds(parsed.at),
        ...(parsed.mandateId ? { mandateId: parseContractId(parsed.mandateId) } : {}),
        label: parsed.label,
        hash: parseTxHash(parsed.hash),
        status: parsed.status,
        ...(parsed.error ? { error: parsed.error } : {}),
        explorerUrl: parsed.explorerUrl,
      });
    } catch {
      // Ignore corrupt line
    }
  }
  return out;
}
