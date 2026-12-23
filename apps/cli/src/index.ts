#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BLEND_TESTNET_ORACLE,
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  DEFAULT_LOSS_LIMITS,
  MandateClient,
  PORTAGE_TESTNET_RECEIVER,
  RUN_MODES,
  Runner,
  StellarClient,
  apr7ToPercent,
  blendPoolName,
  blendSupplyApr,
  buildRefinancePlan,
  computeEquity,
  createEphemeralSigner,
  STRATEGIES,
  MAINNET_MARKET,
  parseStrategyKind,
  defaultDecisionsPath,
  defaultHeartbeatsPath,
  defaultPerpVenueFromDeployment,
  defaultRiskStatePath,
  fetchLiveXlmPrice,
  fundFriendbot,
  loadDeploymentRecord,
  loadReportSignerSeed,
  loanHealth,
  parseAccountId,
  parseBps,
  parseContractId,
  parseLedgerSeq,
  type StrategyId,
  parseTokenAmount,
  perpMetadataFromDeployment,
  price18ToDecimal,
  readBlendOraclePrice18,
  readBlendPoolConfig,
  readBlendPositions,
  readBlendReserve,
  readLatestSignedReport,
  readMandateIdleSupplies,
  readMandateLoanSnapshot,
  readRecentDecisions,
  readZenexPositions,
  resolveMandateId,
  stellarCliSigner,
  txExplorerUrl,
  JsonlDecisionSink,
  JsonlHeartbeatSink,
  type ContractId,
  type DeploymentRecord,
  type Mandate,
  type RunMode,
  type Signer,
  type Venue,
} from "@redline/core";
import {
  getBoolFlag,
  getNumberFlag,
  getStringFlag,
  parseCliArgs,
  parseUsdcToStroops,
} from "./args.js";
import { formatDecisionLine, formatHeartbeatLine, formatUsdc } from "./format.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

const DEFAULT_OWNER_IDENTITY = process.env.OWNER_IDENTITY ?? "redline-deployer";
const DEFAULT_AGENT_IDENTITY = process.env.AGENT_IDENTITY ?? "redline-agent";
const DEFAULT_REPORT_SIGNER_PATH = resolve(repoRoot, ".local/report-signer.json");
const SIMULATED_DEFAULT_BALANCE = parseTokenAmount(200_000_000n); // 20 USDC

function deploymentPath(network = "testnet"): string {
  return resolve(repoRoot, "deployments", `${network}.json`);
}

function loadTestnetDeployment(): DeploymentRecord {
  const path = deploymentPath("testnet");
  if (!existsSync(path)) {
    throw new Error(`Deployment record not found: ${path}`);
  }
  return loadDeploymentRecord(path);
}

function makeSimulatedMandate(
  deployment: DeploymentRecord,
  strategy: StrategyId,
  venue: ReturnType<typeof defaultPerpVenueFromDeployment>,
  mandateId?: ContractId,
): Mandate {
  const placeholderAccount = parseAccountId(
    "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  );
  return {
    id: mandateId ?? venue.market,
    owner: placeholderAccount,
    agent: placeholderAccount,
    token: parseContractId(deployment.token),
    router: parseContractId(deployment.contracts.router),
    strategy,
    mode: "Normal",
    lifecycle: "Active",
    lastHeartbeatLedger: parseLedgerSeq(0),
    limits: {
      venues: [venue],
      maxOrderNotional: parseTokenAmount(200_000_000n),
      maxPositionNotional: parseTokenAmount(400_000_000n),
      maxLeverageBps: parseBps(50_000),
      expiresAtLedger: parseLedgerSeq(10_000_000),
      heartbeatLedgers: 60,
      unwindBounty: parseTokenAmount(1_000_000n),
      loss: DEFAULT_LOSS_LIMITS,
    },
  };
}

function printHelp(): void {
  console.log(
    [
      "Usage: redline <command> [options]",
      "",
      "Commands:",
      `  run      --mode replay|paper|live|shadow [--strategy ${Object.keys(STRATEGIES).join("|")}]`,
      "           [--mandate <name|C...>] [--scenario <name>]",
      "           [--fixture <path>] [--interval <sec>] [--max-ticks N] [--until-round-trip]",
      "  status   [--mandate <name|C...>]",
      "  arm      [--mandate <name|C...>] [--deposit <usdc>]",
      "  stop     [--mandate <name|C...>] [--as owner|agent]",
      "  unwind   [--mandate <name|C...>] [--as <identity>]",
      "  refinance --mandate <name|C...> [--plan] [--to <pool>] [--receiver <addr>]",
      "  deployments [network]",
    ].join("\n"),
  );
}

async function cmdRun(flags: Readonly<Record<string, string | boolean>>): Promise<void> {
  const rawMode = getStringFlag(flags, "mode");
  if (!rawMode || !Object.hasOwn(RUN_MODES, rawMode)) {
    throw new Error(`--mode must be one of: ${Object.keys(RUN_MODES).join(", ")}`);
  }
  const runMode = rawMode as RunMode;
  const spec = RUN_MODES[runMode];

  const deployment = loadTestnetDeployment();
  const strategyKind = parseStrategyKind(flags.strategy ?? "trend");
  const baseVenue = defaultPerpVenueFromDeployment(deployment);
  const venue = runMode === "shadow" ? { ...baseVenue, market: MAINNET_MARKET } : baseVenue;
  const strategy = STRATEGIES[strategyKind].create(venue.market);
  const perpMetadata = perpMetadataFromDeployment(deployment);

  const mandateRef = getStringFlag(flags, "mandate");
  const scenario = getStringFlag(flags, "scenario");
  const fixturePath = getStringFlag(flags, "fixture");
  const intervalSec = getNumberFlag(flags, "interval");
  const maxTicks = getNumberFlag(flags, "max-ticks");
  const untilRoundTrip = getBoolFlag(flags, "until-round-trip");
  const intervalMs = intervalSec !== undefined ? Math.max(500, Math.round(intervalSec * 1000)) : 5_000;

  let mandate: Mandate;
  let stellar: StellarClient | undefined;
  let mandateClient: MandateClient | undefined;
  let agentSigner: Signer | undefined;
  let reportSignerSeed: Uint8Array | undefined;

  if (runMode === "shadow") {
    if (mandateRef || scenario || fixturePath) throw new Error("Shadow uses a virtual Mandate and live mainnet reads only");
    console.log(`[shadow] strategy=${strategyKind} markProxy="coinbase" spot=sdex market=${venue.market} execution=none`);
  }
  if (spec.needsKeys) {
    const mandateId = resolveMandateId(mandateRef, deployment);
    stellar = new StellarClient();
    mandateClient = new MandateClient(stellar, mandateId, { perpMetadata });
    mandate = await mandateClient.state();
    agentSigner = stellarCliSigner(DEFAULT_AGENT_IDENTITY);
    if (agentSigner.address !== mandate.agent) {
      throw new Error(
        `Keystore agent ${DEFAULT_AGENT_IDENTITY} (${agentSigner.address}) does not match Mandate agent (${mandate.agent})`,
      );
    }
    reportSignerSeed = loadReportSignerSeed(DEFAULT_REPORT_SIGNER_PATH);
  } else {
    const resolvedId = mandateRef ? resolveMandateId(mandateRef, deployment) : undefined;
    mandate = makeSimulatedMandate(deployment, strategy.id, venue, resolvedId);
  }

  // Simulated runs never share a log with a live Mandate, so status and the console show only real decisions there.
  const decisionsPath =
    spec.execution === "testnet"
      ? defaultDecisionsPath(repoRoot, mandate.id)
      : resolve(repoRoot, ".local", "agent", runMode, ...(runMode === "shadow" ? [strategyKind] : []), "decisions.jsonl");
  const heartbeatsPath = defaultHeartbeatsPath(decisionsPath);
  const riskStatePath = spec.execution === "testnet" ? defaultRiskStatePath(decisionsPath) : undefined;
  const decisionSink = new JsonlDecisionSink(decisionsPath);
  if (spec.execution !== "testnet") writeFileSync(decisionsPath, "");
  const heartbeatSink = spec.execution === "testnet" ? new JsonlHeartbeatSink(heartbeatsPath) : undefined;

  const abortController = new AbortController();
  const onSig = () => abortController.abort();
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);

  const runner = new Runner({
    runMode,
    mandate,
    venue,
    strategy,
    onError: err => console.error(String(err)),
    scenario,
    fixturePath,
    intervalMs,
    maxTicks,
    untilRoundTrip,
    initialSimulatedBalance: SIMULATED_DEFAULT_BALANCE,
    decisionSink,
    heartbeatSink,
    riskStatePath,
    stellar,
    mandateClient,
    agentSigner,
    reportSignerSeed,
    signal: abortController.signal,
    onDecision: (d) => console.log(formatDecisionLine(d)),
    onHeartbeat: (hb) => console.log(formatHeartbeatLine(hb)),
  });

  try {
    const summary = await runner.run();
    console.log(
      `[summary] runMode=${summary.runMode} ticks=${summary.ticksProcessed} decisions=${summary.decisionsLogged} opens=${summary.opens} closes=${summary.closes} modeChanges=${summary.modeChanges} heartbeats=${summary.heartbeats.length} roundTrip=${summary.roundTripComplete} finalEquity=${formatUsdc(summary.finalEquity)} finalMode=${summary.finalMode}`,
    );
  } finally {
    process.removeListener("SIGINT", onSig);
    process.removeListener("SIGTERM", onSig);
  }
}

async function cmdStatus(flags: Readonly<Record<string, string | boolean>>): Promise<void> {
  const deployment = loadTestnetDeployment();
  const venue = defaultPerpVenueFromDeployment(deployment);
  const mandateId = resolveMandateId(getStringFlag(flags, "mandate"), deployment);
  const stellar = new StellarClient();
  const client = new MandateClient(stellar, mandateId, {
    perpMetadata: perpMetadataFromDeployment(deployment),
  });

  const [mandate, unwindable, latest, liveTick] = await Promise.all([
    client.state(),
    client.unwindable(),
    stellar.latestLedger(),
    fetchLiveXlmPrice(venue.feedId).catch(() => null),
  ]);
  const lendingPools = mandate.limits.venues
    .filter((v): v is Extract<Venue, { kind: "lending" }> => v.kind === "lending")
    .map((v) => v.pool);

  const [idleBalance, positions, idleSupplies, loan] = await Promise.all([
    client.idleBalance(mandate.token),
    readZenexPositions(stellar, venue, mandateId),
    lendingPools.length > 0 ? readMandateIdleSupplies(client, lendingPools) : Promise.resolve([]),
    lendingPools.length > 0
      ? readMandateLoanSnapshot(stellar, client, mandate.token, latest.closeTime).catch(() => null)
      : Promise.resolve(null),
  ]);

  const equity = liveTick
    ? computeEquity(idleBalance, positions, liveTick, { idleSupplies, loan })
    : parseTokenAmount(
        idleBalance + idleSupplies.reduce((acc, s) => acc + s.amount, 0n),
      );
  const ledgersSinceHb = latest.sequence - mandate.lastHeartbeatLedger;

  console.log(`Mandate:    ${mandate.id}`);
  console.log(`Owner:      ${mandate.owner}`);
  console.log(`Agent:      ${mandate.agent}`);
  console.log(`Lifecycle:  ${mandate.lifecycle}`);
  console.log(`Mode:       ${mandate.mode}`);
  console.log(`Unwindable: ${unwindable ?? "None"}`);
  console.log(
    `Heartbeat:  last=${mandate.lastHeartbeatLedger} current=${latest.sequence} (age=${ledgersSinceHb}/${mandate.limits.heartbeatLedgers} ledgers)`,
  );
  console.log(
    `Limits:     maxOrder=${formatUsdc(mandate.limits.maxOrderNotional, 2)} maxPos=${formatUsdc(mandate.limits.maxPositionNotional, 2)} maxLev=${(mandate.limits.maxLeverageBps / 10_000).toFixed(2)}x expires=${mandate.limits.expiresAtLedger} bounty=${formatUsdc(mandate.limits.unwindBounty, 2)}`,
  );
  console.log(`Idle USDC:  ${formatUsdc(idleBalance)}`);
  if (lendingPools.length > 0) {
    if (idleSupplies.length === 0) {
      console.log("Supplied:   0.0000 USDC");
    } else {
      const aprRows = await Promise.all(
        idleSupplies.map(async (s) => {
          const [cfg, res] = await Promise.all([
            readBlendPoolConfig(stellar, s.pool).catch(() => null),
            readBlendReserve(stellar, s.pool, mandate.token).catch(() => null),
          ]);
          const apr = cfg && res ? `${apr7ToPercent(blendSupplyApr(res, cfg.backstopRate)).toFixed(2)}% APR` : "APR n/a";
          return `${blendPoolName(s.pool)}: ${formatUsdc(s.amount)} (${apr})`;
        }),
      );
      console.log(`Supplied:   ${aprRows.join(" | ")}`);
    }
    if (!loan) {
      console.log("Loan:       none");
    } else {
      const blendXlmPx = await readBlendOraclePrice18(
        stellar,
        BLEND_TESTNET_ORACLE,
        loan.collateral,
      ).catch(() => null);
      const feedH = liveTick ? loanHealth(loan, liveTick.price).toFixed(3) : "n/a";
      const blendH = blendXlmPx ? loanHealth(loan, blendXlmPx).toFixed(3) : "n/a";
      console.log(
        `Loan:       pool=${blendPoolName(loan.pool)} collateral=${(Number(loan.collateralAmount) / 1e7).toFixed(2)} XLM debt=${formatUsdc(loan.debt, 2)} health(feed)=${feedH} health(blend)=${blendH}`,
      );
    }
  }
  console.log(
    `Equity:     ${formatUsdc(equity)}${liveTick ? ` (XLM/USD=$${price18ToDecimal(liveTick.price, 5)} live)` : ""}`,
  );
  if (positions.length === 0) {
    console.log("Positions:  flat");
  } else {
    console.log("Positions:");
    for (const p of positions) {
      console.log(
        `  - ${p.side.toUpperCase()} notional=${formatUsdc(p.notional, 2)} margin=${formatUsdc(p.margin, 2)} entry=$${price18ToDecimal(p.entryPrice, 5)} unlocksAt=${p.unlocksAt}`,
      );
    }
  }

  const decisionsPath = defaultDecisionsPath(repoRoot, mandateId);
  const recent = readRecentDecisions(decisionsPath, 5);
  if (recent.length > 0) {
    console.log(`Recent decisions (${recent.length}):`);
    for (const r of recent) {
      console.log(
        `  ${r.id} at=${r.at} mode=${r.observation.mode} intent=${JSON.stringify(r.intent)} verdict=${JSON.stringify(r.verdict)} outcome=${JSON.stringify(r.outcome)}`,
      );
    }
  }
}

async function cmdArm(flags: Readonly<Record<string, string | boolean>>): Promise<void> {
  const deployment = loadTestnetDeployment();
  const mandateId = resolveMandateId(getStringFlag(flags, "mandate"), deployment);
  const stellar = new StellarClient();
  const client = new MandateClient(stellar, mandateId, {
    perpMetadata: perpMetadataFromDeployment(deployment),
  });
  const owner = stellarCliSigner(DEFAULT_OWNER_IDENTITY);

  const depositStr = getStringFlag(flags, "deposit");
  if (depositStr !== undefined) {
    const amount = parseUsdcToStroops(depositStr);
    const depRes = await client.deposit(owner, amount);
    console.log(
      `[arm] deposit ${formatUsdc(amount, 2)}: status=${depRes.status} ${txExplorerUrl(depRes.txHash)}`,
    );
    if (depRes.status !== "SUCCESS") {
      throw new Error(`Deposit failed: ${depRes.error ?? depRes.txHash}`);
    }
  }

  const modeRes = await client.setMode(owner, "Normal");
  console.log(`[arm] set_mode(Normal): status=${modeRes.status} ${txExplorerUrl(modeRes.txHash)}`);
  if (modeRes.status !== "SUCCESS") {
    throw new Error(`set_mode(Normal) failed: ${modeRes.error ?? modeRes.txHash}`);
  }
}

async function cmdStop(flags: Readonly<Record<string, string | boolean>>): Promise<void> {
  const deployment = loadTestnetDeployment();
  const mandateId = resolveMandateId(getStringFlag(flags, "mandate"), deployment);
  const asRole = getStringFlag(flags, "as") ?? "owner";
  if (asRole !== "owner" && asRole !== "agent") {
    throw new Error(`--as must be "owner" or "agent", got "${asRole}"`);
  }
  const identity = asRole === "owner" ? DEFAULT_OWNER_IDENTITY : DEFAULT_AGENT_IDENTITY;
  const caller = stellarCliSigner(identity);
  const stellar = new StellarClient();
  const client = new MandateClient(stellar, mandateId, {
    perpMetadata: perpMetadataFromDeployment(deployment),
  });

  const res = await client.setMode(caller, "Stopped");
  console.log(
    `[stop] as=${asRole} (${caller.address}) set_mode(Stopped): status=${res.status} ${txExplorerUrl(res.txHash)}`,
  );
  if (res.status !== "SUCCESS") {
    throw new Error(`set_mode(Stopped) failed: ${res.error ?? res.txHash}`);
  }
}

async function cmdUnwind(flags: Readonly<Record<string, string | boolean>>): Promise<void> {
  const deployment = loadTestnetDeployment();
  const mandateId = resolveMandateId(getStringFlag(flags, "mandate"), deployment);
  const stellar = new StellarClient();
  const client = new MandateClient(stellar, mandateId, {
    perpMetadata: perpMetadataFromDeployment(deployment),
  });

  const [mandate, reason] = await Promise.all([client.state(), client.unwindable()]);
  if (!reason) {
    throw new Error(`Mandate ${mandateId} is not unwindable yet (lifecycle=${mandate.lifecycle}).`);
  }

  const asIdentity = getStringFlag(flags, "as");
  let caller: Signer;
  if (asIdentity) {
    const resolvedIdentity =
      asIdentity === "owner"
        ? DEFAULT_OWNER_IDENTITY
        : asIdentity === "agent"
          ? DEFAULT_AGENT_IDENTITY
          : asIdentity;
    caller = stellarCliSigner(resolvedIdentity);
  } else {
    caller = createEphemeralSigner();
    console.log(`[unwind] funding ephemeral stranger ${caller.address} via Friendbot...`);
    await fundFriendbot(caller.address);
    const trustRes = await stellar.ensureTrustline(caller);
    if (trustRes.status !== "SUCCESS") {
      throw new Error(`Failed to establish USDC trustline for stranger: ${trustRes.error}`);
    }
    console.log(`[unwind] stranger USDC trustline: ${txExplorerUrl(trustRes.txHash)}`);
  }

  const reportSeed = loadReportSignerSeed(DEFAULT_REPORT_SIGNER_PATH);
  const decisionsPath = defaultDecisionsPath(repoRoot, mandateId);
  const cachedReport = readLatestSignedReport(decisionsPath);
  const { closeTime } = await stellar.latestLedger();

  const priceMap = new Map<ContractId, Uint8Array>();
  for (const venue of mandate.limits.venues) {
    if (venue.kind !== "perp") continue;
    if (
      cachedReport &&
      cachedReport.market === venue.market &&
      closeTime - cachedReport.observedAt <= 50 &&
      cachedReport.observedAt <= closeTime + 10
    ) {
      priceMap.set(venue.market, Uint8Array.from(Buffer.from(cachedReport.signedHex, "hex")));
    } else {
      const liveTick = await fetchLiveXlmPrice(venue.feedId);
      const { signed } = await stellar.buildSignedPriceReport(liveTick, reportSeed);
      priceMap.set(venue.market, signed);
    }
  }

  const [ownerBefore, callerBefore] = await Promise.all([
    stellar.tokenBalance(mandate.token, mandate.owner),
    stellar.tokenBalance(mandate.token, caller.address),
  ]);

  const unwindRes = await client.unwind(caller, priceMap);
  if (unwindRes.status !== "SUCCESS") {
    throw new Error(
      `unwind failed: ${unwindRes.error ?? unwindRes.status} ${txExplorerUrl(unwindRes.txHash)}`,
    );
  }

  const [ownerAfter, callerAfter] = await Promise.all([
    stellar.tokenBalance(mandate.token, mandate.owner),
    stellar.tokenBalance(mandate.token, caller.address),
  ]);
  const bountyPaid = callerAfter - callerBefore;
  const returnedToOwner =
    typeof unwindRes.returnValue === "bigint" ? unwindRes.returnValue : ownerAfter - ownerBefore;

  console.log(`[unwind] reason=${reason}`);
  console.log(`[unwind] caller=${caller.address}`);
  console.log(`[unwind] bounty=${formatUsdc(bountyPaid)}`);
  console.log(`[unwind] returnedToOwner=${formatUsdc(returnedToOwner)}`);
  console.log(`[unwind] tx=${txExplorerUrl(unwindRes.txHash)}`);
}

async function cmdRefinance(flags: Readonly<Record<string, string | boolean>>): Promise<void> {
  const deployment = loadTestnetDeployment();
  const venue = defaultPerpVenueFromDeployment(deployment);
  const mandateId = resolveMandateId(getStringFlag(flags, "mandate"), deployment);
  const planOnly = getBoolFlag(flags, "plan");

  const stellar = new StellarClient();
  const client = new MandateClient(stellar, mandateId, {
    perpMetadata: perpMetadataFromDeployment(deployment),
  });
  const [mandate, latest] = await Promise.all([client.state(), stellar.latestLedger()]);
  const loan = await readMandateLoanSnapshot(stellar, client, mandate.token, latest.closeTime);
  if (!loan) {
    throw new Error(`Mandate ${mandateId} has no active Blend loan.`);
  }

  const fromPool = loan.pool;
  const toPoolFlag = getStringFlag(flags, "to");
  const toPool = toPoolFlag
    ? parseContractId(toPoolFlag)
    : fromPool === BLEND_V2_POOL
      ? BLEND_V2_1_POOL
      : BLEND_V2_POOL;
  const receiverFlag = getStringFlag(flags, "receiver");
  const receiver = receiverFlag ? parseContractId(receiverFlag) : PORTAGE_TESTNET_RECEIVER;

  const [srcDebtRes, dstDebtRes, dstCollatRes, blendXlmPx, feedTick] = await Promise.all([
    readBlendReserve(stellar, fromPool, mandate.token),
    readBlendReserve(stellar, toPool, mandate.token),
    readBlendReserve(stellar, toPool, loan.collateral),
    readBlendOraclePrice18(stellar, BLEND_TESTNET_ORACLE, loan.collateral),
    fetchLiveXlmPrice(venue.feedId),
  ]);

  const plan = buildRefinancePlan({
    fromPool,
    toPool,
    receiver,
    loan,
    sourceDebtReserve: srcDebtRes,
    destDebtReserve: dstDebtRes,
    destCollateralReserve: dstCollatRes,
    feedPrice18: feedTick.price,
    blendOraclePrice18: blendXlmPx,
  });

  console.log(`Mandate:    ${mandateId}`);
  console.log(`Route:      ${blendPoolName(plan.fromPool)} (${plan.fromPool}) -> ${blendPoolName(plan.toPool)} (${plan.toPool})`);
  console.log(`Receiver:   ${plan.receiver} (route supported: ${plan.supportedRoute ? "yes, V2 -> V2.1" : "no, V2 -> V2.1 only"})`);
  console.log(`Collateral: ${(Number(plan.collateralAmount) / 1e7).toFixed(4)} XLM`);
  console.log(`Debt:       ${formatUsdc(plan.debtAmount)}`);
  console.log(
    `Borrow APR: ${apr7ToPercent(plan.sourceBorrowApr7).toFixed(2)}% -> ${apr7ToPercent(plan.destBorrowApr7).toFixed(2)}% (${plan.aprDeltaBps >= 0 ? "+" : ""}${plan.aprDeltaBps} bps)${plan.destinationCostsMore ? " [destination costs more]" : ""}`,
  );
  console.log(
    `Health (our feed):   ${plan.healthFeed.before.toFixed(3)} -> ${plan.healthFeed.after.toFixed(3)}`,
  );
  console.log(
    `Health (Blend mock): ${plan.healthBlend.before.toFixed(3)} -> ${plan.healthBlend.after.toFixed(3)}`,
  );

  if (planOnly) return;
  if (!plan.supportedRoute) {
    throw new Error("Refinance route is V2 -> V2.1 only with the Portage receiver.");
  }

  const agent = stellarCliSigner(DEFAULT_AGENT_IDENTITY);
  const res = await client.refinance(agent, toPool, receiver);
  console.log(`[refinance] status=${res.status} ${txExplorerUrl(res.txHash)}`);
  if (res.status !== "SUCCESS") {
    throw new Error(`Refinance failed: ${res.error ?? res.txHash}`);
  }
  const [srcAfter, dstAfter] = await Promise.all([
    readBlendPositions(stellar, fromPool, mandateId),
    readBlendPositions(stellar, toPool, mandateId),
  ]);
  console.log(
    `[refinance] post-positions: sourceLiabilities=${Object.keys(srcAfter.liabilities).length} destLiabilities=${Object.keys(dstAfter.liabilities).length}`,
  );
}

function cmdDeployments(positionals: readonly string[]): void {
  const network = positionals[0] ?? "testnet";
  const file = deploymentPath(network);
  if (!existsSync(file)) {
    throw new Error(`Deployment record not found: ${file}`);
  }
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  console.log(JSON.stringify(parsed, null, 2));
}

async function main(): Promise<void> {
  const { command, positionals, flags } = parseCliArgs(process.argv.slice(2));
  if (command === "help" || command === "--help" || command === "-h" || getBoolFlag(flags, "help")) {
    printHelp();
    return;
  }

  switch (command) {
    case "run":
      await cmdRun(flags);
      return;
    case "status":
      await cmdStatus(flags);
      return;
    case "arm":
      await cmdArm(flags);
      return;
    case "stop":
      await cmdStop(flags);
      return;
    case "unwind":
      await cmdUnwind(flags);
      return;
    case "refinance":
      await cmdRefinance(flags);
      return;
    case "deployments":
      cmdDeployments(positionals);
      return;
    default:
      printHelp();
      throw new Error(`Unknown command: ${command}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
