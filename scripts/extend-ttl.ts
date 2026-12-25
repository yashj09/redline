import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Operation,
  SorobanDataBuilder,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";
import {
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  PORTAGE_TESTNET_RECEIVER,
  SimulationError,
  StellarClient,
  loadDeploymentRecord,
  stellarCliSigner,
  type DeploymentRecord,
  type Signer,
  type TxSubmissionResult,
} from "@redline/core";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const deploymentsPath = resolve(repoRoot, "deployments/testnet.json");

const DEFAULT_BASE_TARGET_ISO = "2027-01-31T00:00:00Z";
const DEFAULT_SAFETY_MARGIN_DAYS = 7;
const DEFAULT_MAX_ENTRY_TTL = 3_110_400;
const FALLBACK_SECONDS_PER_LEDGER = 5.0;
const LEDGER_QUERY_BATCH_SIZE = 150;
const RESTORE_BATCH_SIZE = 8;
const EXTEND_DATA_BATCH_SIZE = 40;
const EXTEND_CODE_BATCH_SIZE = 6;
const EXTEND_INCLUSION_BUFFER_LEDGERS = 120;

type EntryKind = "instance" | "code" | "data";
type EntryStatus = "ok" | "short" | "archived";

interface TrackedEntry {
  readonly name: string;
  readonly kind: EntryKind;
  readonly key: xdr.LedgerKey;
  readonly keyB64: string;
  readonly required: boolean;
}

interface EntryReport {
  readonly entry: TrackedEntry;
  readonly liveUntil: number | null;
  readonly approxDate: string;
  readonly status: EntryStatus;
}

interface CliArgs {
  readonly checkOnly: boolean;
  readonly recordTxs: boolean;
  readonly targetDate: Date;
  readonly targetLabel: string;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let checkOnly = false;
  let recordTxs = false;
  let untilRaw: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--record") {
      recordTxs = true;
    } else if (arg === "--until") {
      untilRaw = argv[i + 1];
      if (!untilRaw) {
        throw new Error("--until requires an ISO date argument");
      }
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: scripts/extend-ttl.sh [--check] [--until <ISO date>] [--record]\n" +
          `  Default target: ${DEFAULT_BASE_TARGET_ISO} + ${DEFAULT_SAFETY_MARGIN_DAYS}d safety margin (2027-02-07T00:00:00Z).`,
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (untilRaw) {
    const parsed = new Date(untilRaw);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid --until ISO date: ${untilRaw}`);
    }
    return {
      checkOnly,
      recordTxs,
      targetDate: parsed,
      targetLabel: parsed.toISOString(),
    };
  }

  const baseMs = Date.parse(DEFAULT_BASE_TARGET_ISO);
  const withMargin = new Date(baseMs + DEFAULT_SAFETY_MARGIN_DAYS * 86_400_000);
  return {
    checkOnly,
    recordTxs,
    targetDate: withMargin,
    targetLabel: `${withMargin.toISOString()} (${DEFAULT_BASE_TARGET_ISO} + ${DEFAULT_SAFETY_MARGIN_DAYS}d margin)`,
  };
}

function makeContractDataKey(contractId: string, key: xdr.ScVal): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function makeContractCodeKey(hashHex: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({
      hash: Buffer.from(hashHex, "hex"),
    }),
  );
}

function makeTracked(name: string, kind: EntryKind, key: xdr.LedgerKey, required: boolean): TrackedEntry {
  return { name, kind, key, keyB64: key.toXDR("base64"), required };
}

function extractWasmHashFromEntry(entry: rpc.Api.LedgerEntryResult): string | null {
  if (entry.val.type !== "contractData") return null;
  const cd = entry.val.value;
  if (cd.val.type !== "scvContractInstance") return null;
  const exec = cd.val.value.executable;
  if (exec.type !== "contractExecutableWasm") return null;
  return Buffer.from(exec.value.toXDR()).toString("hex");
}

function isArchivedEntry(
  entry: rpc.Api.LedgerEntryResult | undefined,
  latestLedger: number,
  required: boolean,
): boolean {
  if (!entry) return required;
  const liveUntil = entry.liveUntilLedgerSeq;
  return liveUntil === undefined || liveUntil === 0 || liveUntil < latestLedger;
}

async function batchGetLedgerEntries(
  server: rpc.Server,
  keys: readonly xdr.LedgerKey[],
): Promise<{ latestLedger: number; byKey: Map<string, rpc.Api.LedgerEntryResult> }> {
  const uniqueKeys = new Map<string, xdr.LedgerKey>();
  for (const key of keys) {
    uniqueKeys.set(key.toXDR("base64"), key);
  }
  const list = [...uniqueKeys.values()];
  const byKey = new Map<string, rpc.Api.LedgerEntryResult>();
  let latestLedger = 0;

  for (let i = 0; i < list.length; i += LEDGER_QUERY_BATCH_SIZE) {
    const chunk = list.slice(i, i + LEDGER_QUERY_BATCH_SIZE);
    const res = await server.getLedgerEntries(...chunk);
    latestLedger = Math.max(latestLedger, res.latestLedger);
    for (const entry of res.entries) {
      byKey.set(entry.key.toXDR("base64"), entry);
    }
  }
  return { latestLedger, byKey };
}

interface NetworkTiming {
  readonly latestLedger: number;
  readonly latestCloseTime: number;
  readonly secondsPerLedger: number;
  readonly maxEntryTtl: number;
  readonly targetLedger: number;
  readonly extendTo: number;
}

async function readNetworkTiming(server: rpc.Server, targetDate: Date): Promise<NetworkTiming> {
  const [health, archivalRes] = await Promise.all([
    server.getHealth(),
    server.getLedgerEntries(
      xdr.LedgerKey.configSetting(
        new xdr.LedgerKeyConfigSetting({
          configSettingId: xdr.ConfigSettingId.configSettingStateArchival,
        }),
      ),
    ),
  ]);

  const latestLedger = health.latestLedger;
  const latestCloseTime = Number(health.latestLedgerCloseTime);
  const oldestLedger = health.oldestLedger;
  const oldestCloseTime = Number(health.oldestLedgerCloseTime);

  let secondsPerLedger = FALLBACK_SECONDS_PER_LEDGER;
  if (
    Number.isFinite(latestCloseTime) &&
    Number.isFinite(oldestCloseTime) &&
    latestLedger > oldestLedger &&
    latestCloseTime > oldestCloseTime
  ) {
    secondsPerLedger = (latestCloseTime - oldestCloseTime) / (latestLedger - oldestLedger);
  }

  let maxEntryTtl = DEFAULT_MAX_ENTRY_TTL;
  const archivalEntry = archivalRes.entries[0];
  if (archivalEntry?.val.type === "configSetting") {
    const setting = archivalEntry.val.value.value;
    if (typeof setting === "object" && setting !== null && "maxEntryTtl" in setting) {
      const parsed = Number((setting as { maxEntryTtl: number }).maxEntryTtl);
      if (Number.isFinite(parsed) && parsed > 0) {
        maxEntryTtl = parsed;
      }
    }
  }

  const maxExtendTo = maxEntryTtl - 1;
  const targetUnixSec = Math.floor(targetDate.getTime() / 1000);
  const rawLedgersNeeded = Math.max(0, Math.ceil((targetUnixSec - latestCloseTime) / secondsPerLedger));

  let ledgersNeeded = rawLedgersNeeded;
  if (rawLedgersNeeded > maxExtendTo) {
    console.warn(
      `[warn] Requested target requires ${rawLedgersNeeded} ledgers, exceeding network maxEntryTtl (${maxEntryTtl}); clamping to ${maxExtendTo} ledgers.`,
    );
    ledgersNeeded = maxExtendTo;
  }

  const targetLedger = latestLedger + ledgersNeeded;
  const extendTo =
    ledgersNeeded === 0
      ? 0
      : Math.min(ledgersNeeded + EXTEND_INCLUSION_BUFFER_LEDGERS, maxExtendTo);

  return {
    latestLedger,
    latestCloseTime,
    secondsPerLedger,
    maxEntryTtl,
    targetLedger,
    extendTo,
  };
}

function buildBaseEntries(deployment: DeploymentRecord): {
  readonly instances: TrackedEntry[];
  readonly storage: TrackedEntry[];
} {
  const instances: TrackedEntry[] = [];
  const ourContractIds: Array<{ name: string; id: string }> = [];

  for (const [name, id] of Object.entries(deployment.contracts)) {
    if (!id) continue;
    ourContractIds.push({ name: `contract:${name}`, id });
    instances.push(makeTracked(`contract:${name}`, "instance", new Contract(id).getFootprint(), true));
  }

  for (const [name, id] of Object.entries(deployment.mandate?.instances ?? {})) {
    if (!id) continue;
    ourContractIds.push({ name: `mandate:${name}`, id });
    instances.push(makeTracked(`mandate:${name}`, "instance", new Contract(id).getFootprint(), true));
  }

  const externalContracts: Array<{ name: string; id: string }> = [
    { name: "ext:portage", id: PORTAGE_TESTNET_RECEIVER },
    { name: "ext:blendV2", id: BLEND_V2_POOL },
    { name: "ext:blendV2.1", id: BLEND_V2_1_POOL },
    { name: "ext:usdc", id: deployment.token },
  ];
  for (const ext of externalContracts) {
    instances.push(makeTracked(ext.name, "instance", new Contract(ext.id).getFootprint(), true));
  }

  const storage: TrackedEntry[] = [
    makeTracked(
      "market:MarketData",
      "data",
      makeContractDataKey(deployment.contracts.market, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("MarketData")])),
      true,
    ),
    makeTracked(
      "factory:Pools[market]",
      "data",
      makeContractDataKey(
        deployment.contracts.factory,
        xdr.ScVal.scvVec([
          xdr.ScVal.scvSymbol("Pools"),
          new Address(deployment.contracts.market).toScVal(),
        ]),
      ),
      true,
    ),
  ];

  const balanceHolders = [...ourContractIds, { name: "ext:portage", id: PORTAGE_TESTNET_RECEIVER }];
  for (const holder of balanceHolders) {
    storage.push(
      makeTracked(
        `usdc:Balance[${holder.name}]`,
        "data",
        makeContractDataKey(
          deployment.token,
          xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(holder.id).toScVal()]),
        ),
        false,
      ),
    );
  }

  return { instances, storage };
}

async function discoverAllEntries(
  server: rpc.Server,
  deployment: DeploymentRecord,
): Promise<{
  readonly entries: TrackedEntry[];
  readonly byKey: Map<string, rpc.Api.LedgerEntryResult>;
  readonly latestLedger: number;
}> {
  const { instances, storage } = buildBaseEntries(deployment);
  const initialKeys = [...instances.map((e) => e.key), ...storage.map((e) => e.key)];
  const firstPass = await batchGetLedgerEntries(server, initialKeys);

  const codeLabels = new Map<string, string[]>();
  if (deployment.mandate?.wasmHash) {
    codeLabels.set(deployment.mandate.wasmHash, ["mandate.wasmHash"]);
  }
  for (const inst of instances) {
    const res = firstPass.byKey.get(inst.keyB64);
    if (!res) continue;
    const wasmHash = extractWasmHashFromEntry(res);
    if (wasmHash) {
      const labels = codeLabels.get(wasmHash) ?? [];
      labels.push(inst.name);
      codeLabels.set(wasmHash, labels);
    }
  }

  const codes: TrackedEntry[] = [...codeLabels.entries()].map(([hashHex, labels]) =>
    makeTracked(`code:${labels.join(",")}`, "code", makeContractCodeKey(hashHex), true),
  );

  const codePass = await batchGetLedgerEntries(
    server,
    codes.map((c) => c.key),
  );
  const byKey = new Map(firstPass.byKey);
  for (const [k, v] of codePass.byKey) {
    byKey.set(k, v);
  }

  const existingStorage = storage.filter((entry) => entry.required || byKey.has(entry.keyB64));
  return {
    entries: [...instances, ...codes, ...existingStorage],
    byKey,
    latestLedger: Math.max(firstPass.latestLedger, codePass.latestLedger),
  };
}

function approxDateForLedger(liveUntil: number, timing: NetworkTiming): string {
  const deltaSec = (liveUntil - timing.latestLedger) * timing.secondsPerLedger;
  return new Date((timing.latestCloseTime + deltaSec) * 1000).toISOString().slice(0, 16) + "Z";
}

function evaluateEntries(
  entries: readonly TrackedEntry[],
  byKey: ReadonlyMap<string, rpc.Api.LedgerEntryResult>,
  timing: NetworkTiming,
): EntryReport[] {
  return entries.map((entry) => {
    const found = byKey.get(entry.keyB64);
    if (isArchivedEntry(found, timing.latestLedger, entry.required)) {
      return {
        entry,
        liveUntil: found?.liveUntilLedgerSeq ?? null,
        approxDate: "-",
        status: "archived",
      };
    }
    const liveUntil = found!.liveUntilLedgerSeq!;
    const status: EntryStatus = liveUntil >= timing.targetLedger ? "ok" : "short";
    return {
      entry,
      liveUntil,
      approxDate: approxDateForLedger(liveUntil, timing),
      status,
    };
  });
}

function printReportTable(reports: readonly EntryReport[], timing: NetworkTiming): void {
  const headers = ["NAME", "KIND", "LIVE_UNTIL", "APPROX_DATE", "STATUS"];
  const rows = reports.map((r) => [
    r.entry.name,
    r.entry.kind,
    r.liveUntil === null ? "-" : String(r.liveUntil),
    r.approxDate,
    r.status,
  ]);

  const widths = headers.map((h, idx) =>
    Math.max(h.length, ...rows.map((row) => row[idx]!.length)),
  );
  const formatRow = (cols: readonly string[]) =>
    cols.map((c, idx) => c.padEnd(widths[idx]!)).join("  ");

  console.log(formatRow(headers));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const row of rows) {
    console.log(formatRow(row));
  }

  const counts = { ok: 0, short: 0, archived: 0 };
  for (const r of reports) counts[r.status] += 1;
  console.log(
    `\nSummary (latest=${timing.latestLedger}, target=${timing.targetLedger}, rate=${timing.secondsPerLedger.toFixed(3)}s/ledger): ` +
      `${counts.ok} ok, ${counts.short} short, ${counts.archived} archived`,
  );
}

async function submitBatchedFootprintOp(
  stellar: StellarClient,
  signer: Signer,
  mode: "restore" | "extend",
  keys: readonly xdr.LedgerKey[],
  batchSize: number,
  extendTo: number,
): Promise<string[]> {
  const txHashes: string[] = [];

  const submitChunk = async (chunk: readonly xdr.LedgerKey[]): Promise<void> => {
    const op =
      mode === "restore"
        ? Operation.restoreFootprint({})
        : Operation.extendFootprintTtl({ extendTo });
    const sorobanData =
      mode === "restore"
        ? new SorobanDataBuilder().setReadWrite([...chunk]).build()
        : new SorobanDataBuilder().setReadOnly([...chunk]).build();

    let res: TxSubmissionResult;
    try {
      res = await stellar.submitOperation(signer, op, { sorobanData });
    } catch (err) {
      // Split batches automatically if WASM code bytes exceed a single tx's disk-read/write budget.
      if (err instanceof SimulationError && chunk.length > 1) {
        const mid = Math.floor(chunk.length / 2);
        await submitChunk(chunk.slice(0, mid));
        await submitChunk(chunk.slice(mid));
        return;
      }
      throw err;
    }

    if (res.status !== "SUCCESS") {
      throw new Error(`${mode} tx failed: ${res.error ?? res.status} (${res.txHash})`);
    }
    console.log(`[tx] ${mode} (${chunk.length} keys): ${res.txHash} -> ${res.status} (ledger ${res.ledger ?? "?"})`);
    txHashes.push(res.txHash);
  };

  for (let i = 0; i < keys.length; i += batchSize) {
    await submitChunk(keys.slice(i, i + batchSize));
  }
  return txHashes;
}

function recordTxsToDeployment(restoreTxs: readonly string[], extendTxs: readonly string[]): void {
  if (restoreTxs.length === 0 && extendTxs.length === 0) return;
  const raw = JSON.parse(readFileSync(deploymentsPath, "utf8")) as Record<string, unknown>;
  const txs = { ...((raw.txs as Record<string, string> | undefined) ?? {}) };
  if (restoreTxs.length === 1) {
    txs.ttlRestore = restoreTxs[0]!;
  } else {
    restoreTxs.forEach((h, idx) => {
      txs[`ttlRestore${idx + 1}`] = h;
    });
  }
  extendTxs.forEach((h, idx) => {
    txs[`ttlExtend${idx + 1}`] = h;
  });
  raw.txs = txs;
  writeFileSync(deploymentsPath, JSON.stringify(raw, null, 2) + "\n");
  console.log(`Recorded ${restoreTxs.length + extendTxs.length} TTL tx(s) in deployments/testnet.json`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const deployment = loadDeploymentRecord(deploymentsPath);
  const stellar = new StellarClient();

  let timing = await readNetworkTiming(stellar.server, args.targetDate);
  console.log(
    `Target: ${args.targetLabel} -> ledger ${timing.targetLedger} ` +
      `(current ${timing.latestLedger}, rate ${timing.secondsPerLedger.toFixed(3)}s/ledger, maxTTL ${timing.maxEntryTtl})`,
  );

  let state = await discoverAllEntries(stellar.server, deployment);
  let reports = evaluateEntries(state.entries, state.byKey, timing);

  if (args.checkOnly) {
    printReportTable(reports, timing);
    const bad = reports.filter((r) => r.status !== "ok");
    if (bad.length > 0) {
      process.exitCode = 1;
    }
    return;
  }

  const restoreTxs: string[] = [];
  const extendTxs: string[] = [];
  let signer: Signer | null = null;
  const getSigner = (): Signer => {
    if (!signer) {
      const identity = process.env.DEPLOYER_IDENTITY ?? "redline-deployer";
      signer = stellarCliSigner(identity);
      console.log(`Signer (${identity}): ${signer.address}`);
    }
    return signer;
  };

  // Restore pass (up to 2 rounds so an archived instance missing its executable hash reveals its code on round 2).
  for (let round = 0; round < 2; round += 1) {
    const archived = reports.filter((r) => r.status === "archived");
    if (archived.length === 0) break;
    const uniqueKeys = [...new Map(archived.map((r) => [r.entry.keyB64, r.entry.key])).values()];
    console.log(`\nRestoring ${uniqueKeys.length} archived entry(ies)...`);
    const hashes = await submitBatchedFootprintOp(
      stellar,
      getSigner(),
      "restore",
      uniqueKeys,
      RESTORE_BATCH_SIZE,
      0,
    );
    restoreTxs.push(...hashes);
    timing = await readNetworkTiming(stellar.server, args.targetDate);
    state = await discoverAllEntries(stellar.server, deployment);
    reports = evaluateEntries(state.entries, state.byKey, timing);
  }

  const shortEntries = reports.filter((r) => r.status === "short");
  if (shortEntries.length > 0 && timing.extendTo > 0) {
    const uniqueNonCode = [
      ...new Map(
        shortEntries
          .filter((r) => r.entry.kind !== "code")
          .map((r) => [r.entry.keyB64, r.entry.key]),
      ).values(),
    ];
    const uniqueCode = [
      ...new Map(
        shortEntries
          .filter((r) => r.entry.kind === "code")
          .map((r) => [r.entry.keyB64, r.entry.key]),
      ).values(),
    ];
    console.log(
      `\nExtending ${uniqueNonCode.length} instance/data entry(ies) and ${uniqueCode.length} code entry(ies) by ${timing.extendTo} ledgers...`,
    );
    if (uniqueNonCode.length > 0) {
      extendTxs.push(
        ...(await submitBatchedFootprintOp(
          stellar,
          getSigner(),
          "extend",
          uniqueNonCode,
          EXTEND_DATA_BATCH_SIZE,
          timing.extendTo,
        )),
      );
    }
    if (uniqueCode.length > 0) {
      extendTxs.push(
        ...(await submitBatchedFootprintOp(
          stellar,
          getSigner(),
          "extend",
          uniqueCode,
          EXTEND_CODE_BATCH_SIZE,
          timing.extendTo,
        )),
      );
    }
  } else if (restoreTxs.length === 0) {
    console.log("\nAll tracked entries are already live past the target. Nothing to send.");
  }

  if (args.recordTxs) {
    recordTxsToDeployment(restoreTxs, extendTxs);
  }

  console.log("\nFinal check:");
  timing = await readNetworkTiming(stellar.server, args.targetDate);
  state = await discoverAllEntries(stellar.server, deployment);
  reports = evaluateEntries(state.entries, state.byKey, timing);
  printReportTable(reports, timing);

  if (reports.some((r) => r.status !== "ok")) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
