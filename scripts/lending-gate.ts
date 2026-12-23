import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BLEND_TESTNET_ORACLE,
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  InMemoryDecisionSink,
  MandateClient,
  PORTAGE_TESTNET_RECEIVER,
  Runner,
  STRATEGIES,
  STROOPS,
  StellarClient,
  TESTNET_USDC_ASSET,
  TESTNET_XLM_SAC,
  apr7ToPercent,
  assertTestnet,
  buildDeployMandateOperation,
  buildRefinancePlan,
  computePriceBound,
  createEphemeralSigner,
  defaultPerpVenueFromDeployment,
  fetchLiveXlmPrice,
  hedgeCoveragePct,
  fundFriendbot,
  loadDeploymentRecord,
  loadReportSignerSeed,
  parseBps,
  parseContractId,
  parseLedgerSeq,
  parseTokenAmount,
  perpMetadataFromDeployment,
  price18ToDecimal,
  readBlendOraclePrice18,
  readBlendPositions,
  readBlendReserve,
  readMandateLoanSnapshot,
  readZenexPositions,
  stellarCliSigner,
  txExplorerUrl,
  type ContractId,
  type Limits,
  type TxHash,
  type Venue,
} from "../packages/core/dist/index.js";
import { SimulationError } from "../packages/core/dist/stellar.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const deploymentsPath = resolve(repoRoot, "deployments/testnet.json");
const reportSignerPath = resolve(repoRoot, ".local/report-signer.json");

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`GATE CHECK FAILED: ${msg}`);
}

function fmtUsdc(v: bigint): string {
  return `${(Number(v) / 1e7).toFixed(4)} USDC`;
}

function fmtXlm(v: bigint): string {
  return `${(Number(v) / 1e7).toFixed(4)} XLM`;
}

function jsonBigInt(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
}

async function verifyTxSuccess(stellar: StellarClient, hash: TxHash, label: string): Promise<number> {
  const raw = await stellar.fetchRawTransaction(hash);
  assert(
    raw.status === "SUCCESS",
    `${label}: getTransaction(${hash}) expected SUCCESS, got ${raw.status}`,
  );
  const ledger = raw.ledger ?? 0;
  console.log(`  [verified] ${label}: tx=${hash} ledger=${ledger} ${txExplorerUrl(hash)}`);
  return ledger;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  const deployment = loadDeploymentRecord(deploymentsPath);
  const wasmHash = deployment.mandate?.wasmHash;
  assert(wasmHash, "deployments/testnet.json missing mandate.wasmHash");

  const stellar = new StellarClient();
  assertTestnet(stellar.networkPassphrase);

  const owner = stellarCliSigner("redline-deployer");
  const agent = stellarCliSigner("redline-agent");
  const reportSeed = loadReportSignerSeed(reportSignerPath);

  const usdc = parseContractId(deployment.token);
  const router = parseContractId(deployment.contracts.router);
  const perpVenue = defaultPerpVenueFromDeployment(deployment);
  const perpMetadata = perpMetadataFromDeployment(deployment);

  const allVenues: readonly Venue[] = [
    perpVenue,
    { kind: "lending", pool: BLEND_V2_POOL },
    { kind: "lending", pool: BLEND_V2_1_POOL },
    { kind: "refinancer", receiver: PORTAGE_TESTNET_RECEIVER },
  ];

  const txs: Record<string, TxHash> = {};
  const instances: Record<string, ContractId> = {};

  console.log("=== Redline Day 6 Testnet Lending Gate ===");
  console.log(`Owner:      ${owner.address}`);
  console.log(`Agent:      ${agent.address}`);
  console.log(`WasmHash:   ${wasmHash}`);
  console.log(`Market:     ${perpVenue.market}`);
  console.log(`Blend V2:   ${BLEND_V2_POOL}`);
  console.log(`Blend V2.1: ${BLEND_V2_1_POOL}`);
  console.log(`Receiver:   ${PORTAGE_TESTNET_RECEIVER}`);

  const deployFreshMandate = async (name: string, maxOrderUsdc: bigint, maxPosUsdc: bigint) => {
    const { sequence } = await stellar.latestLedger();
    const limits: Limits = {
      venues: allVenues,
      maxOrderNotional: parseTokenAmount(maxOrderUsdc * STROOPS),
      maxPositionNotional: parseTokenAmount(maxPosUsdc * STROOPS),
      maxLeverageBps: parseBps(50_000),
      expiresAtLedger: parseLedgerSeq(sequence + 50_000),
      heartbeatLedgers: 60,
      unwindBounty: parseTokenAmount(1_000_000n),
      loss: {
        maxDailyLoss: parseTokenAmount(250_000_000n),
        maxDrawdownBps: parseBps(4_000),
      },
    };
    const { op, mandateId } = buildDeployMandateOperation({
      owner: owner.address,
      agent: agent.address,
      token: usdc,
      router,
      limits,
      wasmHash,
    });
    const res = await stellar.submitOperation(owner, op);
    assert(res.status === "SUCCESS", `deploy ${name} failed: ${res.error}`);
    await verifyTxSuccess(stellar, res.txHash, `deploy ${name} (${mandateId})`);
    instances[name] = mandateId;
    return {
      mandateId,
      txHash: res.txHash,
      client: new MandateClient(stellar, mandateId, { perpMetadata, loss: limits.loss }),
    };
  };

  // ---------------------------------------------------------------------------
  // Step 1: Supply idle margin
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 1: Supply idle margin ---");
  const idleMandate = await deployFreshMandate("day6Idle", 20n, 40n);
  txs.day6Step1Deploy = idleMandate.txHash;

  const dep1 = await idleMandate.client.deposit(owner, parseTokenAmount(15n * STROOPS));
  assert(dep1.status === "SUCCESS", `deposit failed: ${dep1.error}`);
  await verifyTxSuccess(stellar, dep1.txHash, "step1 deposit 15 USDC");
  txs.day6Step1Deposit = dep1.txHash;

  const arm1 = await idleMandate.client.setMode(owner, "Normal");
  assert(arm1.status === "SUCCESS", `arm failed: ${arm1.error}`);
  await verifyTxSuccess(stellar, arm1.txHash, "step1 arm Normal");
  txs.day6Step1Arm = arm1.txHash;

  const sup1 = await idleMandate.client.supplyIdle(
    agent,
    BLEND_V2_POOL,
    parseTokenAmount(14n * STROOPS),
  );
  assert(sup1.status === "SUCCESS", `supply_idle failed: ${sup1.error}`);
  await verifyTxSuccess(stellar, sup1.txHash, "step1 supply_idle 14 USDC -> V2");
  txs.day6Step1SupplyIdle = sup1.txHash;

  const [liquid1, supplied1] = await Promise.all([
    idleMandate.client.idleBalance(usdc),
    idleMandate.client.idleSupplied(BLEND_V2_POOL),
  ]);
  console.log(`  Mandate liquid=${fmtUsdc(liquid1)} supplied(V2)=${fmtUsdc(supplied1)}`);
  assert(liquid1 === 10_000_000n, `expected 1 USDC liquid, got ${liquid1}`);
  assert(supplied1 >= 139_900_000n, `expected ~14 USDC supplied, got ${supplied1}`);

  // ---------------------------------------------------------------------------
  // Step 2: Withdraw and trade in ONE tx (open_funded)
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 2: Withdraw and trade (open_funded) ---");
  const liveTick2 = await fetchLiveXlmPrice(perpVenue.feedId);
  const { signed: signed2 } = await stellar.buildSignedPriceReport(liveTick2, reportSeed);
  const priceBound2 = computePriceBound("open", "long", liveTick2);
  let openFundedMode: "single-tx" | "two-tx-fallback" = "single-tx";

  try {
    const ofRes = await idleMandate.client.openFunded(agent, BLEND_V2_POOL, {
      market: perpVenue.market,
      side: "long",
      notional: parseTokenAmount(10n * STROOPS),
      margin: parseTokenAmount(3n * STROOPS),
      priceBound: priceBound2,
      signedPrice: signed2,
    });
    assert(ofRes.status === "SUCCESS", `open_funded failed: ${ofRes.error}`);
    await verifyTxSuccess(stellar, ofRes.txHash, "step2 open_funded (1 tx Blend withdraw + Zenex fill)");
    txs.day6Step2OpenFunded = ofRes.txHash;
  } catch (err) {
    if (
      err instanceof SimulationError &&
      /budget|resource|instruction|footprint|exceeded/i.test(err.rawSimulationError)
    ) {
      console.log(`  open_funded exceeded network resource limits: ${err.rawSimulationError}`);
      console.log("  Falling back to two transactions: recall_idle + open");
      openFundedMode = "two-tx-fallback";
      const recRes = await idleMandate.client.recallIdle(
        agent,
        BLEND_V2_POOL,
        parseTokenAmount(25_000_000n),
      );
      assert(recRes.status === "SUCCESS", `fallback recall_idle failed: ${recRes.error}`);
      await verifyTxSuccess(stellar, recRes.txHash, "step2 fallback recall_idle");
      txs.day6Step2FallbackRecall = recRes.txHash;

      const freshTick = await fetchLiveXlmPrice(perpVenue.feedId);
      const { signed: freshSigned } = await stellar.buildSignedPriceReport(freshTick, reportSeed);
      const openRes = await idleMandate.client.open(agent, {
        market: perpVenue.market,
        side: "long",
        notional: parseTokenAmount(10n * STROOPS),
        margin: parseTokenAmount(3n * STROOPS),
        priceBound: computePriceBound("open", "long", freshTick),
        signedPrice: freshSigned,
      });
      assert(openRes.status === "SUCCESS", `fallback open failed: ${openRes.error}`);
      await verifyTxSuccess(stellar, openRes.txHash, "step2 fallback open");
      txs.day6Step2FallbackOpen = openRes.txHash;
    } else {
      throw err;
    }
  }

  const [liquid2, supplied2, pos2] = await Promise.all([
    idleMandate.client.idleBalance(usdc),
    idleMandate.client.idleSupplied(BLEND_V2_POOL),
    readZenexPositions(stellar, perpVenue, idleMandate.mandateId),
  ]);
  const longPos2 = pos2.find((p) => p.side === "long");
  console.log(
    `  Mode=${openFundedMode} liquid=${fmtUsdc(liquid2)} supplied(V2)=${fmtUsdc(supplied2)} longNotional=${fmtUsdc(longPos2?.notional ?? 0n)}`,
  );
  assert(longPos2 && longPos2.notional === 100_000_000n, "expected 10 USDC long position on Zenex");
  assert(supplied2 < supplied1 - 19_000_000n, "expected Blend V2 idle supply to drop by ~2.01 USDC");

  // ---------------------------------------------------------------------------
  // Step 3: Hedge open via the agent Runner under labelled `crash` scenario
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 3: Hedge open (Runner + hedge strategy + crash scenario) ---");
  const loanMandate = await deployFreshMandate("day6", 100n, 100n);
  txs.day6Step3Deploy = loanMandate.txHash;

  // The hedge fills at the scenario price and unwinds at the live one, so the deposit absorbs that loss.
  const dep3 = await loanMandate.client.deposit(owner, parseTokenAmount(25n * STROOPS));
  assert(dep3.status === "SUCCESS", `step3 deposit failed: ${dep3.error}`);
  await verifyTxSuccess(stellar, dep3.txHash, "step3 deposit 25 USDC");
  txs.day6Step3Deposit = dep3.txHash;

  const arm3 = await loanMandate.client.setMode(owner, "Normal");
  assert(arm3.status === "SUCCESS", `step3 arm failed: ${arm3.error}`);
  await verifyTxSuccess(stellar, arm3.txHash, "step3 arm Normal");
  txs.day6Step3Arm = arm3.txHash;

  const openLoanRes = await loanMandate.client.openLoan(
    owner,
    BLEND_V2_POOL,
    TESTNET_XLM_SAC,
    parseTokenAmount(800n * STROOPS),
    parseTokenAmount(55n * STROOPS),
  );
  assert(openLoanRes.status === "SUCCESS", `open_loan failed: ${openLoanRes.error}`);
  await verifyTxSuccess(stellar, openLoanRes.txHash, "step3 owner open_loan (800 XLM / 55 USDC on V2)");
  txs.day6Step3OpenLoan = openLoanRes.txHash;

  const loanAfterOpen = await loanMandate.client.loan();
  assert(loanAfterOpen !== null, "loan() returned null after open_loan");
  console.log(
    `  Mandate loan: pool=${loanAfterOpen.pool} collat=${fmtXlm(loanAfterOpen.collateralAmount)} debt=${fmtUsdc(loanAfterOpen.debtAmount)}`,
  );

  // Run the actual Runner with strategy `hedge` and labelled `crash` scenario.
  const stateForRunner = await loanMandate.client.state();
  const sink3 = new InMemoryDecisionSink();
  const abort3 = new AbortController();
  let hedgeOpenTx: TxHash | null = null;

  const runner3 = new Runner({
    runMode: "live",
    mandate: stateForRunner,
    venue: perpVenue,
    strategy: STRATEGIES.hedge.create(perpVenue.market),
    scenario: "crash",
    intervalMs: 2_500,
    maxTicks: 20,
    decisionSink: sink3,
    stellar,
    mandateClient: loanMandate.client,
    agentSigner: agent,
    reportSignerSeed: reportSeed,
    signal: abort3.signal,
    onDecision: (d) => {
      console.log(
        `  [runner] ${d.id} px=$${price18ToDecimal(d.observation.tick.price, 5)} intent=${d.intent.kind} verdict=${d.verdict.kind} outcome=${d.outcome.kind} | ${d.rationale}`,
      );
      if (
        d.intent.kind === "open" &&
        d.intent.side === "short" &&
        d.outcome.kind === "submitted" &&
        d.outcome.status === "SUCCESS"
      ) {
        hedgeOpenTx = d.outcome.txHash;
        abort3.abort();
      }
    },
    onError: (e) => console.error(`  [runner err] ${e instanceof Error ? e.message : String(e)}`),
  });

  const summary3 = await runner3.run();
  assert(hedgeOpenTx !== null, `Runner did not open hedge short (opens=${summary3.opens})`);
  await verifyTxSuccess(stellar, hedgeOpenTx, "step3 runner hedge short open");
  txs.day6Step3HedgeOpen = hedgeOpenTx;

  const pos3 = await readZenexPositions(stellar, perpVenue, loanMandate.mandateId);
  const shortPos3 = pos3.find((p) => p.side === "short");
  assert(shortPos3 && shortPos3.notional > 0n, "expected open short hedge position on Zenex");
  console.log(
    `  Zenex short hedge: notional=${fmtUsdc(shortPos3.notional)} margin=${fmtUsdc(shortPos3.margin)} unlocksAt=${shortPos3.unlocksAt}`,
  );

  const covered3 = hedgeCoveragePct(loanAfterOpen, shortPos3);
  console.log(`  Hedge covers ${covered3.toFixed(1)}% of the collateral's XLM`);
  assert(covered3 >= 95 && covered3 <= 105, `hedge covers ${covered3}% of collateral, expected ~100%`);

  // ---------------------------------------------------------------------------
  // Step 4: Refinance V2 -> V2.1 via Portage receiver
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 4: Refinance V2 -> V2.1 ---");
  const [v2Before, v21Before, srcRes, dstDebtRes, dstCollatRes, blendXlmPx, feedTick4, snap4] =
    await Promise.all([
      readBlendPositions(stellar, BLEND_V2_POOL, loanMandate.mandateId),
      readBlendPositions(stellar, BLEND_V2_1_POOL, loanMandate.mandateId),
      readBlendReserve(stellar, BLEND_V2_POOL, usdc),
      readBlendReserve(stellar, BLEND_V2_1_POOL, usdc),
      readBlendReserve(stellar, BLEND_V2_1_POOL, TESTNET_XLM_SAC),
      readBlendOraclePrice18(stellar, BLEND_TESTNET_ORACLE, TESTNET_XLM_SAC),
      fetchLiveXlmPrice(perpVenue.feedId),
      readMandateLoanSnapshot(
        stellar,
        loanMandate.client,
        usdc,
        (await stellar.latestLedger()).closeTime,
      ),
    ]);
  assert(snap4 !== null, "loan snapshot missing before refinance");
  const plan = buildRefinancePlan({
    fromPool: BLEND_V2_POOL,
    toPool: BLEND_V2_1_POOL,
    receiver: PORTAGE_TESTNET_RECEIVER,
    loan: snap4,
    sourceDebtReserve: srcRes,
    destDebtReserve: dstDebtRes,
    destCollateralReserve: dstCollatRes,
    feedPrice18: feedTick4.price,
    blendOraclePrice18: blendXlmPx,
  });
  console.log(
    `  Plan: V2 borrow=${apr7ToPercent(plan.sourceBorrowApr7).toFixed(2)}% -> V2.1 borrow=${apr7ToPercent(plan.destBorrowApr7).toFixed(2)}% (destCostsMore=${plan.destinationCostsMore}) | feedHealth ${plan.healthFeed.before.toFixed(3)} -> ${plan.healthFeed.after.toFixed(3)} | blendHealth ${plan.healthBlend.before.toFixed(3)} -> ${plan.healthBlend.after.toFixed(3)}`,
  );
  console.log(`  Before V2 positions:   ${jsonBigInt(v2Before)}`);
  console.log(`  Before V2.1 positions: ${jsonBigInt(v21Before)}`);

  const refiRes = await loanMandate.client.refinance(
    agent,
    BLEND_V2_1_POOL,
    PORTAGE_TESTNET_RECEIVER,
  );
  assert(refiRes.status === "SUCCESS", `refinance failed: ${refiRes.error}`);
  await verifyTxSuccess(stellar, refiRes.txHash, "step4 agent refinance V2 -> V2.1");
  txs.day6Step4Refinance = refiRes.txHash;

  const [v2After, v21After, receiverBal, loanAfterRefi] = await Promise.all([
    readBlendPositions(stellar, BLEND_V2_POOL, loanMandate.mandateId),
    readBlendPositions(stellar, BLEND_V2_1_POOL, loanMandate.mandateId),
    stellar.tokenBalance(usdc, PORTAGE_TESTNET_RECEIVER),
    loanMandate.client.loan(),
  ]);
  console.log(`  After V2 positions:    ${jsonBigInt(v2After)}`);
  console.log(`  After V2.1 positions:  ${jsonBigInt(v21After)}`);
  console.log(`  Receiver USDC balance: ${fmtUsdc(receiverBal)}`);
  assert(Object.keys(v2After.liabilities).length === 0, "V2 liabilities not empty after refinance");
  assert(Object.keys(v2After.collateral).length === 0, "V2 collateral not empty after refinance");
  assert(Object.keys(v21After.liabilities).length > 0, "V2.1 liabilities empty after refinance");
  assert(Object.keys(v21After.collateral).length > 0, "V2.1 collateral empty after refinance");
  assert(receiverBal === 0n, `receiver holds ${receiverBal} USDC, expected 0`);
  assert(loanAfterRefi?.pool === BLEND_V2_1_POOL, `loan().pool is ${loanAfterRefi?.pool}, expected V2.1`);

  // ---------------------------------------------------------------------------
  // Step 5: Unwind a Mandate with idle supply + perp short + loan
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 5: Unwind Mandate with idle supply, perp short, and loan ---");
  // Ensure there is idle supply in V2 as well (in case runner didn't supply idle on a hold tick).
  let idleOnLoanMandate = await loanMandate.client.idleSupplied(BLEND_V2_POOL);
  if (idleOnLoanMandate === 0n) {
    const sup5 = await loanMandate.client.supplyIdle(
      agent,
      BLEND_V2_POOL,
      parseTokenAmount(5n * STROOPS),
    );
    assert(sup5.status === "SUCCESS", `step5 supply_idle failed: ${sup5.error}`);
    await verifyTxSuccess(stellar, sup5.txHash, "step5 supply_idle 5 USDC -> V2");
    txs.day6Step5SupplyIdle = sup5.txHash;
    idleOnLoanMandate = await loanMandate.client.idleSupplied(BLEND_V2_POOL);
  }
  console.log(`  Pre-unwind idleSupplied(V2)=${fmtUsdc(idleOnLoanMandate)}`);
  assert(idleOnLoanMandate > 0n, "expected positive idle supply before unwind");

  // Wait past Zenex notional_lock before unwinding.
  for (let i = 0; i < 20; i++) {
    const { closeTime } = await stellar.latestLedger();
    if (closeTime > shortPos3.unlocksAt) break;
    const waitSec = Math.min(10, Math.max(3, shortPos3.unlocksAt - closeTime + 2));
    console.log(`  Waiting ${waitSec}s for Zenex notional lock (closeTime=${closeTime}, unlocksAt=${shortPos3.unlocksAt})...`);
    await sleep(waitSec * 1000);
  }

  const kill5 = await loanMandate.client.kill(owner);
  assert(kill5.status === "SUCCESS", `step5 kill failed: ${kill5.error}`);
  await verifyTxSuccess(stellar, kill5.txHash, "step5 owner kill()");
  txs.day6Step5Kill = kill5.txHash;

  const stranger = createEphemeralSigner();
  await fundFriendbot(stranger.address);
  const strTrust = await stellar.ensureTrustline(stranger, TESTNET_USDC_ASSET);
  assert(strTrust.status === "SUCCESS", `stranger trustline failed: ${strTrust.error}`);

  const [ownerUsdcBefore, ownerXlmBefore, strangerBefore] = await Promise.all([
    stellar.tokenBalance(usdc, owner.address),
    stellar.tokenBalance(TESTNET_XLM_SAC, owner.address),
    stellar.tokenBalance(usdc, stranger.address),
  ]);

  const tick5 = await fetchLiveXlmPrice(perpVenue.feedId);
  const { signed: signed5 } = await stellar.buildSignedPriceReport(tick5, reportSeed);
  const unwind5 = await loanMandate.client.unwind(
    stranger,
    new Map([[perpVenue.market, signed5]]),
  );
  assert(unwind5.status === "SUCCESS", `step5 unwind failed: ${unwind5.error}`);
  await verifyTxSuccess(stellar, unwind5.txHash, "step5 stranger unwind (idle + perp + loan)");
  txs.day6Step5Unwind = unwind5.txHash;

  const [
    finalState5,
    finalLoan5,
    finalIdle5,
    finalMandateBal5,
    finalPos5,
    ownerUsdcAfter,
    ownerXlmAfter,
    strangerAfter,
  ] = await Promise.all([
    loanMandate.client.state(),
    loanMandate.client.loan(),
    loanMandate.client.idleSupplied(BLEND_V2_POOL),
    loanMandate.client.idleBalance(usdc),
    readZenexPositions(stellar, perpVenue, loanMandate.mandateId),
    stellar.tokenBalance(usdc, owner.address),
    stellar.tokenBalance(TESTNET_XLM_SAC, owner.address),
    stellar.tokenBalance(usdc, stranger.address),
  ]);

  const ownerUsdcDelta = ownerUsdcAfter - ownerUsdcBefore;
  const ownerXlmDelta = ownerXlmAfter - ownerXlmBefore;
  const bountyPaid = strangerAfter - strangerBefore;
  console.log(
    `  Post-unwind: lifecycle=${finalState5.lifecycle} loan=${finalLoan5} idleV2=${fmtUsdc(finalIdle5)} mandateBal=${fmtUsdc(finalMandateBal5)} perps=${finalPos5.length}`,
  );
  console.log(
    `  Returned to owner: USDC +${fmtUsdc(ownerUsdcDelta)}, XLM +${fmtXlm(ownerXlmDelta)} | stranger bounty +${fmtUsdc(bountyPaid)}`,
  );

  assert(finalState5.lifecycle === "Unwound", `expected Unwound, got ${finalState5.lifecycle}`);
  assert(finalLoan5 === null, "expected loan() to be null after full unwind");
  assert(finalIdle5 === 0n, `expected 0 idle supply after unwind, got ${finalIdle5}`);
  assert(finalMandateBal5 === 0n, `expected 0 mandate USDC balance, got ${finalMandateBal5}`);
  assert(finalPos5.length === 0, `expected 0 perp positions, got ${finalPos5.length}`);
  assert(ownerXlmDelta >= 799n * STROOPS, `expected ~800 XLM returned to owner, got ${ownerXlmDelta}`);
  assert(ownerUsdcDelta > 0n, `expected positive USDC returned to owner, got ${ownerUsdcDelta}`);
  assert(bountyPaid === 1_000_000n, `expected 0.1 USDC bounty, got ${bountyPaid}`);

  // ---------------------------------------------------------------------------
  // Step 6: Owner closes a loan whose borrowed USDC is supplied as idle margin
  // ---------------------------------------------------------------------------
  console.log("\n--- Step 6: close_loan pulls supplied USDC back ---");
  const closing = await deployFreshMandate("day6Close", 20n, 40n);
  const steps6: readonly [string, () => ReturnType<typeof closing.client.closeLoan>][] = [
    ["deposit", () => closing.client.deposit(owner, parseTokenAmount(2n * STROOPS))],
    ["arm", () => closing.client.setMode(owner, "Normal")],
    ["openLoan", () => closing.client.openLoan(
      owner, BLEND_V2_POOL, TESTNET_XLM_SAC,
      parseTokenAmount(800n * STROOPS), parseTokenAmount(55n * STROOPS),
    )],
    ["supplyIdle", () => closing.client.supplyIdle(agent, BLEND_V2_POOL, parseTokenAmount(56n * STROOPS))],
    ["closeLoan", () => closing.client.closeLoan(owner, parseTokenAmount(0n))],
  ];
  for (const [name, run] of steps6) {
    const res = await run();
    assert(res.status === "SUCCESS", `step6 ${name} failed: ${res.error}`);
    await verifyTxSuccess(stellar, res.txHash, `step6 ${name}`);
    txs[`day6Step6${name[0]!.toUpperCase()}${name.slice(1)}`] = res.txHash;
  }
  assert((await closing.client.loan()) === null, "expected no loan after close_loan");
  const kill6 = await closing.client.kill(owner);
  assert(kill6.status === "SUCCESS", `step6 kill failed: ${kill6.error}`);
  const unwind6 = await closing.client.unwind(owner, new Map());
  assert(unwind6.status === "SUCCESS", `step6 unwind failed: ${unwind6.error}`);

  // Clean up Mandate 1 (Step 1-2) so deployer recovers its 15 USDC as well.
  console.log("\n--- Cleanup: unwind Step 1-2 Mandate ---");
  for (let i = 0; i < 15; i++) {
    const { closeTime } = await stellar.latestLedger();
    if (closeTime > longPos2.unlocksAt) break;
    await sleep(5_000);
  }
  const kill1 = await idleMandate.client.kill(owner);
  if (kill1.status === "SUCCESS") {
    const tickClean = await fetchLiveXlmPrice(perpVenue.feedId);
    const { signed: signedClean } = await stellar.buildSignedPriceReport(tickClean, reportSeed);
    const unwind1 = await idleMandate.client.unwind(
      owner,
      new Map([[perpVenue.market, signedClean]]),
    );
    if (unwind1.status === "SUCCESS") {
      await verifyTxSuccess(stellar, unwind1.txHash, "cleanup unwind day6Idle");
    }
  }

  // Persist day6 gate txs and instances into deployments/testnet.json.
  const rawDeploy = JSON.parse(readFileSync(deploymentsPath, "utf8")) as Record<string, unknown>;
  const existingTxs = (rawDeploy.txs ?? {}) as Record<string, string>;
  const existingMandate = (rawDeploy.mandate ?? {}) as {
    wasmHash?: string;
    instances?: Record<string, string>;
  };
  rawDeploy.txs = { ...existingTxs, ...txs };
  rawDeploy.mandate = {
    ...existingMandate,
    instances: {
      ...(existingMandate.instances ?? {}),
      ...instances,
    },
  };
  writeFileSync(deploymentsPath, `${JSON.stringify(rawDeploy, null, 2)}\n`, "utf8");
  console.log(`\nUpdated ${deploymentsPath} with day6 instances and tx hashes.`);
  console.log("=== ALL 6 LENDING GATE STEPS PASSED ===");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
