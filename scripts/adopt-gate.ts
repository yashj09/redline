import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address as SdkAddress,
  Contract,
  Operation,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  BLEND_TESTNET_ORACLE,
  BLEND_V2_1_POOL,
  BLEND_V2_POOL,
  MandateClient,
  STROOPS,
  StellarClient,
  TESTNET_USDC_ASSET,
  TESTNET_XLM_SAC,
  apr7ToPercent,
  assertTestnet,
  blendAvailableLiquidity,
  borrowUsdcFromBlend,
  buildAdoptPlan,
  buildDeployMandateOperation,
  computeAdoptDebtLimit,
  createEphemeralSigner,
  defaultPerpVenueFromDeployment,
  fetchLiveXlmPrice,
  fundFriendbot,
  loadDeploymentRecord,
  parseBps,
  parseContractId,
  parseLedgerSeq,
  parseTokenAmount,
  perpMetadataFromDeployment,
  readBlendOraclePrice18,
  readBlendPositions,
  readBlendReserve,
  readWalletLoans,
  scAddress,
  scI128,
  stellarCliSigner,
  txExplorerUrl,
  type ContractId,
  type Limits,
  type TxHash,
  type Venue,
} from "../packages/core/dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const deploymentsPath = resolve(repoRoot, "deployments/testnet.json");

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ADOPT GATE FAILED: ${msg}`);
}

function fmtUsdc(v: bigint): string {
  return `${(Number(v) / 1e7).toFixed(4)} USDC`;
}

function fmtXlm(v: bigint): string {
  return `${(Number(v) / 1e7).toFixed(4)} XLM`;
}

function absDiff(a: bigint, b: bigint): bigint {
  return a >= b ? a - b : b - a;
}

async function verifyTxSuccess(
  stellar: StellarClient,
  hash: TxHash,
  label: string,
): Promise<{ ledger: number; raw: Awaited<ReturnType<StellarClient["fetchRawTransaction"]>> }> {
  const raw = await stellar.fetchRawTransaction(hash);
  assert(
    raw.status === "SUCCESS",
    `${label}: getTransaction(${hash}) expected SUCCESS, got ${raw.status}`,
  );
  const ledger = raw.ledger ?? 0;
  console.log(`  [verified] ${label}: tx=${hash} ledger=${ledger} ${txExplorerUrl(hash)}`);
  return { ledger, raw };
}

function extractAdoptLoanEvent(
  raw: Awaited<ReturnType<StellarClient["fetchRawTransaction"]>>,
  mandateId: ContractId,
): {
  fromPool: string;
  toPool: string;
  collateral: string;
  collateralAmount: bigint;
  debtLimit: bigint;
} | null {
  const contractEvents = raw.events?.contractEventsXdr?.flat() ?? [];
  const diagEvents = raw.events?.diagnosticEventsXdr ?? raw.diagnosticEventsXdr ?? [];

  const parseEvent = (ev: xdr.ContractEvent) => {
    if (!ev.contractId) return null;
    const cid = StrKey.encodeContract(Buffer.from(ev.contractId.toXDR()));
    if (cid !== mandateId) return null;
    const body = ev.body.value;
    const firstTopic = body.topics[0];
    if (
      !firstTopic ||
      firstTopic.type !== "scvSymbol" ||
      firstTopic.value.toString() !== "adopt_loan"
    ) {
      return null;
    }
    const data = scValToNative(body.data) as [string, string, string, bigint, bigint];
    return {
      fromPool: data[0],
      toPool: data[1],
      collateral: data[2],
      collateralAmount: BigInt(data[3]),
      debtLimit: BigInt(data[4]),
    };
  };

  for (const b64 of contractEvents) {
    try {
      const found = parseEvent(xdr.ContractEvent.fromXDR(b64, "base64"));
      if (found) return found;
    } catch {
      // Ignore unparseable entries
    }
  }
  for (const b64 of diagEvents) {
    try {
      const diag = xdr.DiagnosticEvent.fromXDR(b64, "base64");
      const found = parseEvent(diag.event);
      if (found) return found;
    } catch {
      // Ignore unparseable entries
    }
  }
  return null;
}

async function main(): Promise<void> {
  const deployment = loadDeploymentRecord(deploymentsPath);
  const wasmHash = deployment.mandate?.wasmHash;
  const adopterRaw = deployment.contracts.adopter;
  assert(wasmHash, "deployments/testnet.json missing mandate.wasmHash");
  assert(adopterRaw, "deployments/testnet.json missing contracts.adopter");

  const adopterId = parseContractId(adopterRaw);
  const usdc = parseContractId(deployment.token);
  const router = parseContractId(deployment.contracts.router);
  const perpVenue = defaultPerpVenueFromDeployment(deployment);
  const perpMetadata = perpMetadataFromDeployment(deployment);

  const stellar = new StellarClient();
  assertTestnet(stellar.networkPassphrase);
  const agent = stellarCliSigner("redline-agent");

  const txs: Record<string, TxHash> = {};

  console.log("=== Redline Day 7 Testnet Adopt-Loan Gate ===");
  console.log(`Mandate WasmHash: ${wasmHash}`);
  console.log(`Adopter Contract: ${adopterId}`);
  console.log(`Agent:            ${agent.address}`);
  console.log(`Blend V2:         ${BLEND_V2_POOL}`);
  console.log(`Blend V2.1:       ${BLEND_V2_1_POOL}`);

  // 1. Fresh friendbot wallet + USDC trustline
  console.log("\n--- Step 1: Create fresh wallet and USDC trustline ---");
  const wallet = createEphemeralSigner();
  await fundFriendbot(wallet.address);
  console.log(`  Wallet: ${wallet.address}`);

  const trustRes = await stellar.ensureTrustline(wallet, TESTNET_USDC_ASSET);
  assert(trustRes.status === "SUCCESS", `USDC trustline failed: ${trustRes.error}`);
  await verifyTxSuccess(stellar, trustRes.txHash, "day7 wallet USDC trustline");
  txs.day7WalletTrustline = trustRes.txHash;

  // 2. Open an ordinary wallet loan on Blend TestnetV2
  console.log("\n--- Step 2: Open wallet loan on Blend TestnetV2 (1000 XLM / 50 USDC) ---");
  const borrowRes = await borrowUsdcFromBlend(stellar, wallet, {
    poolId: BLEND_V2_POOL,
    usdcSac: usdc,
    collateralXlm: parseTokenAmount(1_000n * STROOPS),
    borrowUsdc: parseTokenAmount(50n * STROOPS),
  });
  assert(borrowRes.status === "SUCCESS", `borrowUsdcFromBlend failed: ${borrowRes.error}`);
  await verifyTxSuccess(stellar, borrowRes.txHash, "day7 wallet Blend V2 loan");
  txs.day7WalletBorrow = borrowRes.txHash;

  // Read wallet loans via core helper + compute pure AdoptPlan
  const { sequence, closeTime } = await stellar.latestLedger();
  const walletLoans = await readWalletLoans(stellar, wallet.address, usdc, {
    observedAt: closeTime,
  });
  assert(walletLoans.length === 1, `expected 1 wallet loan, found ${walletLoans.length}`);
  const firstLoan = walletLoans[0]!;
  assert(
    firstLoan.kind === "adoptable",
    `expected adoptable loan, got ${firstLoan.kind === "unsupported" ? firstLoan.reason : ""}`,
  );
  const walletLoan = firstLoan.loan;

  const [srcDebtRes, dstDebtRes, dstCollatRes, dstPoolUsdcBal, blendXlmPx, feedTick] =
    await Promise.all([
      readBlendReserve(stellar, BLEND_V2_POOL, usdc),
      readBlendReserve(stellar, BLEND_V2_1_POOL, usdc),
      readBlendReserve(stellar, BLEND_V2_1_POOL, TESTNET_XLM_SAC),
      stellar.tokenBalance(usdc, BLEND_V2_1_POOL),
      readBlendOraclePrice18(stellar, BLEND_TESTNET_ORACLE, TESTNET_XLM_SAC),
      fetchLiveXlmPrice(perpVenue.feedId),
    ]);
  const destAvailableUsdc = blendAvailableLiquidity(dstDebtRes, dstPoolUsdcBal);
  const plan = buildAdoptPlan({
    loan: walletLoan,
    sourceDebtReserve: srcDebtRes,
    destDebtReserve: dstDebtRes,
    destCollateralReserve: dstCollatRes,
    destAvailableUsdc,
    feedPrice18: feedTick.price,
    blendOraclePrice18: blendXlmPx,
  });
  console.log(
    `  Wallet loan on V2: collat=${fmtXlm(walletLoan.collateralAmount)} debt=${fmtUsdc(walletLoan.debt)} debtLimit=${fmtUsdc(plan.debtLimit)}`,
  );
  console.log(
    `  Plan: V2 ${apr7ToPercent(plan.sourceBorrowApr7).toFixed(2)}% -> V2.1 ${apr7ToPercent(plan.destBorrowApr7).toFixed(2)}% (destCostsMore=${plan.destinationCostsMore}) | feedHealth ${plan.healthFeed.before.toFixed(3)} -> ${plan.healthFeed.after.toFixed(3)} | canExecute=${plan.canExecute}`,
  );
  assert(plan.canExecute, `AdoptPlan not executable: ${plan.reason}`);

  // 3. Deploy a NEW Mandate owned by wallet with lending allowed
  console.log("\n--- Step 3: Deploy new Mandate owned by wallet ---");
  const venues: readonly Venue[] = [
    perpVenue,
    { kind: "lending", pool: BLEND_V2_POOL },
    { kind: "lending", pool: BLEND_V2_1_POOL },
  ];
  const limits: Limits = {
    venues,
    maxOrderNotional: parseTokenAmount(100n * STROOPS),
    maxPositionNotional: parseTokenAmount(100n * STROOPS),
    maxLeverageBps: parseBps(50_000),
    expiresAtLedger: parseLedgerSeq(sequence + 50_000),
    heartbeatLedgers: 60,
    unwindBounty: parseTokenAmount(1_000_000n),
    loss: {
      maxDailyLoss: parseTokenAmount(250_000_000n),
      maxDrawdownBps: parseBps(4_000),
    },
  };
  const { op: deployOp, mandateId } = buildDeployMandateOperation({
    owner: wallet.address,
    agent: agent.address,
    token: usdc,
    router,
    limits,
    wasmHash,
  });
  const deployRes = await stellar.submitOperation(wallet, deployOp);
  assert(deployRes.status === "SUCCESS", `deploy Mandate failed: ${deployRes.error}`);
  await verifyTxSuccess(stellar, deployRes.txHash, `day7 deploy Mandate (${mandateId})`);
  txs.day7DeployMandate = deployRes.txHash;

  const mandateClient = new MandateClient(stellar, mandateId, {
    perpMetadata,
    loss: limits.loss,
  });

  // 4. Send ONE adopt_loan tx signed ONLY by wallet
  console.log("\n--- Step 4: Adopt wallet loan V2 -> V2.1 in ONE owner-signed tx ---");
  const refreshedLoans = await readWalletLoans(stellar, wallet.address, usdc);
  assert(refreshedLoans.length === 1 && refreshedLoans[0]!.kind === "adoptable", "wallet loan missing before adopt");
  const preCollat = refreshedLoans[0]!.loan.collateralAmount;
  const preDebt = refreshedLoans[0]!.loan.debt;
  const debtLimit = computeAdoptDebtLimit(preDebt);

  const adoptRes = await mandateClient.adoptLoan(
    wallet,
    BLEND_V2_POOL,
    BLEND_V2_1_POOL,
    adopterId,
    debtLimit,
  );
  assert(adoptRes.status === "SUCCESS", `adopt_loan failed: ${adoptRes.error}`);
  const { raw: adoptRaw } = await verifyTxSuccess(
    stellar,
    adoptRes.txHash,
    "day7 adopt_loan (V2 -> V2.1)",
  );
  txs.day7AdoptLoan = adoptRes.txHash;

  // Verify post-conditions
  const [walletV2After, mandateLoanAfter, adopterUsdcAfter, mandateUsdcAfter] = await Promise.all([
    readBlendPositions(stellar, BLEND_V2_POOL, wallet.address),
    mandateClient.loan(),
    stellar.tokenBalance(usdc, adopterId),
    mandateClient.idleBalance(usdc),
  ]);

  console.log(`  Wallet V2 after:  collat=${JSON.stringify(walletV2After.collateral)} liab=${JSON.stringify(walletV2After.liabilities)}`);
  console.log(`  Mandate loan:     pool=${mandateLoanAfter?.pool} collat=${fmtXlm(mandateLoanAfter?.collateralAmount ?? 0n)} debt=${fmtUsdc(mandateLoanAfter?.debtAmount ?? 0n)}`);
  console.log(`  Adopter USDC:     ${fmtUsdc(adopterUsdcAfter)}`);
  console.log(`  Mandate surplus:  ${fmtUsdc(mandateUsdcAfter)}`);

  const adoptEvent = extractAdoptLoanEvent(adoptRaw, mandateId);
  assert(adoptEvent !== null, "adopt_loan event not found in getTransaction events");
  console.log(
    `  [verified] adopt_loan event: from=${adoptEvent.fromPool} to=${adoptEvent.toPool} collat=${adoptEvent.collateralAmount} debtLimit=${adoptEvent.debtLimit}`,
  );
  console.log(
    `  Raw stroops: preCollat=${preCollat} eventCollat=${adoptEvent.collateralAmount} postCollat=${mandateLoanAfter?.collateralAmount} | debtLimit=${debtLimit} postDebt=${mandateLoanAfter?.debtAmount}`,
  );

  assert(
    Object.keys(walletV2After.collateral).length === 0,
    "wallet still has collateral on V2 after adopt_loan",
  );
  assert(
    Object.keys(walletV2After.liabilities).length === 0,
    "wallet still has liabilities on V2 after adopt_loan",
  );
  assert(mandateLoanAfter !== null, "mandate.loan() returned null after adopt_loan");
  assert(
    mandateLoanAfter.pool === BLEND_V2_1_POOL,
    `expected loan on V2.1, got ${mandateLoanAfter.pool}`,
  );
  assert(
    mandateLoanAfter.collateral === TESTNET_XLM_SAC,
    `expected XLM collateral, got ${mandateLoanAfter.collateral}`,
  );
  // Allow 1-stroop share rounding down and tiny positive supply/borrow interest accrued between ledgers.
  assert(
    adoptEvent.collateralAmount >= preCollat - 1n &&
      adoptEvent.collateralAmount <= preCollat + 100_000n,
    `event collateral out of range: before=${preCollat} event=${adoptEvent.collateralAmount}`,
  );
  assert(
    mandateLoanAfter.collateralAmount >= adoptEvent.collateralAmount - 1n &&
      mandateLoanAfter.collateralAmount <= adoptEvent.collateralAmount + 100_000n,
    `post collateral out of range: event=${adoptEvent.collateralAmount} after=${mandateLoanAfter.collateralAmount}`,
  );
  assert(
    mandateLoanAfter.debtAmount >= debtLimit - 1n &&
      mandateLoanAfter.debtAmount <= debtLimit + 100_000n,
    `debt out of range: expected debtLimit=${debtLimit}, got ${mandateLoanAfter.debtAmount}`,
  );
  assert(adopterUsdcAfter === 0n, `expected adopter USDC balance 0, got ${adopterUsdcAfter}`);
  assert(mandateUsdcAfter > 0n, `expected buffer surplus in Mandate, got ${mandateUsdcAfter}`);
  assert(
    absDiff(adoptEvent.debtLimit, debtLimit) === 0n,
    `event debtLimit mismatch: expected ${debtLimit}, got ${adoptEvent.debtLimit}`,
  );

  // 5. Reverse safety check: stranger-signed adopt_loan is refused in simulation
  console.log("\n--- Step 5: Verify stranger-signed adopt_loan is refused in simulation ---");
  const stranger = createEphemeralSigner();
  await fundFriendbot(stranger.address);
  const strangerAcct = await stellar.server.getAccount(stranger.address);
  const invokeArgs = new xdr.InvokeContractArgs({
    contractAddress: new SdkAddress(mandateId).toScAddress(),
    functionName: "adopt_loan",
    args: [
      scAddress(BLEND_V2_POOL),
      scAddress(BLEND_V2_1_POOL),
      scAddress(adopterId),
      scI128(debtLimit),
    ],
  });
  const strangerSourceAuth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invokeArgs),
      subInvocations: [],
    }),
  });
  const strangerTx = new TransactionBuilder(strangerAcct, {
    fee: "100000",
    networkPassphrase: stellar.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(invokeArgs),
        auth: [strangerSourceAuth],
      }),
    )
    .setTimeout(120)
    .build();
  const strangerSim = await stellar.server.simulateTransaction(strangerTx);
  assert(
    rpc.Api.isSimulationError(strangerSim),
    "Expected stranger-signed adopt_loan to be refused in simulation, but simulation succeeded!",
  );
  console.log(`  [verified] stranger-signed adopt_loan refused in simulation: ${strangerSim.error}`);

  // 6. Clean up: close the adopted loan so collateral returns to wallet
  console.log("\n--- Step 6: Cleanup — close_loan so funds return to wallet ---");
  const loanToClose = await mandateClient.loan();
  assert(loanToClose !== null, "expected adopted loan before cleanup close_loan");
  const mandateBalNow = await mandateClient.idleBalance(usdc);
  const walletUsdcNow = await stellar.tokenBalance(usdc, wallet.address);
  const shortfall = loanToClose.debtAmount > mandateBalNow ? loanToClose.debtAmount - mandateBalNow : 0n;
  // Add a small interest buffer to cover ledgers elapsed before inclusion.
  const topUp = parseTokenAmount(shortfall + 500_000n);
  if (walletUsdcNow < topUp) {
    const interestTopUp = parseTokenAmount(topUp - walletUsdcNow + 500_000n);
    const deployer = stellarCliSigner("redline-deployer");
    const fundInterest = await stellar.submitOperation(
      deployer,
      new Contract(usdc).call(
        "transfer",
        scAddress(deployer.address),
        scAddress(wallet.address),
        scI128(interestTopUp),
      ),
    );
    assert(fundInterest.status === "SUCCESS", `interest dust transfer failed: ${fundInterest.error}`);
  }
  const walletXlmBeforeClose = await stellar.tokenBalance(TESTNET_XLM_SAC, wallet.address);

  const closeRes = await mandateClient.closeLoan(wallet, topUp);
  assert(closeRes.status === "SUCCESS", `cleanup close_loan failed: ${closeRes.error}`);
  await verifyTxSuccess(stellar, closeRes.txHash, "day7 cleanup close_loan");
  txs.day7CloseLoan = closeRes.txHash;

  const [loanAfterClose, walletXlmAfterClose] = await Promise.all([
    mandateClient.loan(),
    stellar.tokenBalance(TESTNET_XLM_SAC, wallet.address),
  ]);
  assert(loanAfterClose === null, "expected mandate.loan() == null after close_loan");
  const xlmReturned = walletXlmAfterClose - walletXlmBeforeClose;
  console.log(`  Closed cleanly: loan=null, wallet XLM delta=+${fmtXlm(xlmReturned)}`);
  assert(xlmReturned >= 999n * STROOPS, `expected ~1000 XLM returned to wallet, got ${xlmReturned}`);

  // Persist day7 tx hashes and Mandate instance in deployments/testnet.json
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
      day7Adopt: mandateId,
    },
  };
  writeFileSync(deploymentsPath, `${JSON.stringify(rawDeploy, null, 2)}\n`, "utf8");
  console.log(`\nUpdated ${deploymentsPath} with day7 tx hashes and day7Adopt instance.`);
  console.log("=== ALL DAY 7 ADOPT-LOAN GATE CHECKS PASSED ===");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
