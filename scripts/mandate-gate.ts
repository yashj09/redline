import { assertTestnet } from "../packages/core/src/stellar.js";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  parseFeedId,
  parsePrice18,
  parseUnixSeconds,
  type FeedId,
  type UnixSeconds,
} from "../packages/core/src/domain.js";
import { encodeReport, reportAt, signReport } from "../packages/core/src/report.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const RPC_URL = "https://soroban-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const server = new rpc.Server(RPC_URL);

const USDC_ISSUER = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
const USDC_ASSET = new Asset("USDC", USDC_ISSUER);
const OWNER_IDENTITY = process.env.OWNER_IDENTITY ?? "redline-deployer";
const AGENT_IDENTITY = process.env.AGENT_IDENTITY ?? "redline-agent";

const STROOPS = 10_000_000n;
const MODE_NORMAL = 0;
const MODE_REDUCE_ONLY = 1;

// XLM/USD prices at 18 decimals (consistent with Day 1).
const BASE_PRICE = 250_000_000_000_000_000n; // $0.2500
const BASE_BID = 249_900_000_000_000_000n;
const BASE_ASK = 250_100_000_000_000_000n;

interface Signer {
  address: string;
  sign(tx: Transaction): Transaction;
}

function keypairSigner(kp: Keypair): Signer {
  return {
    address: kp.publicKey(),
    sign(tx) {
      tx.sign(kp);
      return tx;
    },
  };
}

function stellarCliSigner(identity: string): Signer {
  const address = execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim();
  return {
    address,
    sign(tx) {
      const signedXdr = execFileSync(
        "stellar",
        ["tx", "sign", "--network", "testnet", "--sign-with-key", identity],
        { input: tx.toXDR(), encoding: "utf8" },
      ).trim();
      return TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction;
    },
  };
}

const scAddress = (id: string) => new Address(id).toScVal();
const scI128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const scU32 = (v: number) => nativeToScVal(v, { type: "u32" });
const scBool = (v: boolean) => xdr.ScVal.scvBool(v);
const scBytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));

async function latestLedgerInfo(): Promise<{ sequence: number; closeTime: UnixSeconds }> {
  const latest = await server.getLatestLedger();
  const ledgers = await server.getLedgers({
    startLedger: latest.sequence,
    pagination: { limit: 1 },
  });
  const first = ledgers.ledgers[0];
  if (!first) {
    throw new Error(`Could not fetch ledger close time for sequence ${latest.sequence}`);
  }
  return {
    sequence: latest.sequence,
    closeTime: parseUnixSeconds(Number(first.ledgerCloseTime)),
  };
}

async function buildSignedPrice(
  feedId: FeedId,
  seed: Uint8Array,
  price: bigint,
  bid: bigint,
  ask: bigint,
): Promise<{ signed: Uint8Array; closeTime: UnixSeconds }> {
  const { closeTime } = await latestLedgerInfo();
  const fields = reportAt(
    {
      feedId,
      price: parsePrice18(price),
      bid: parsePrice18(bid),
      ask: parsePrice18(ask),
      observedAt: closeTime,
      source: "live",
    },
    closeTime,
  );
  const body = encodeReport(fields);
  return { signed: signReport(body, seed), closeTime };
}

async function readContract<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const dummy = Keypair.random().publicKey();
  const tx = new TransactionBuilder(new Account(dummy, "0"), {
    fee: "1000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulate ${contractId}.${method} failed: ${sim.error}`);
  }
  if (!sim.result) {
    throw new Error(`Simulate ${contractId}.${method} returned no result`);
  }
  return scValToNative(sim.result.retval) as T;
}

async function fetchRawTxJson(hash: string): Promise<{
  status: string;
  ledger?: number;
  diagnosticEventsXdr?: string[];
  events?: { contractEventsXdr?: string[][]; diagnosticEventsXdr?: string[] };
}> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } }),
  });
  const json = (await res.json()) as {
    result: {
      status: string;
      ledger?: number;
      diagnosticEventsXdr?: string[];
      events?: { contractEventsXdr?: string[][]; diagnosticEventsXdr?: string[] };
    };
  };
  return json.result;
}

function decodeEventSummary(eventXdrBase64: string): {
  contractId: string | null;
  topics: unknown[];
  data: unknown;
} {
  const raw = xdr.DiagnosticEvent.fromXDR(eventXdrBase64, "base64");
  const ev = raw.event;
  const cidBuf = ev.contractId;
  const contractId = cidBuf ? Address.contract(Buffer.from(cidBuf.value)).toString() : null;
  const body = ev.body.value;
  const safeNative = (v: xdr.ScVal): unknown => {
    try {
      return scValToNative(v);
    } catch {
      return v.type;
    }
  };
  return {
    contractId,
    topics: body.topics.map(safeNative),
    data: safeNative(body.data),
  };
}

function decodeDiagnosticError(diagEventsXdr: string[]): { contractErrorCode: number | null; raw: string[] } {
  const raw: string[] = [];
  let contractErrorCode: number | null = null;
  for (const b64 of diagEventsXdr) {
    const diag = xdr.DiagnosticEvent.fromXDR(b64, "base64");
    const body = diag.event.body.value;
    const topics = body.topics;
    const firstTopic = topics[0];
    if (firstTopic && firstTopic.type === "scvSymbol" && firstTopic.value.toString() === "error") {
      const errVal = topics[1];
      const msg = (() => {
        try {
          return JSON.stringify(scValToNative(body.data));
        } catch {
          return body.data.type;
        }
      })();
      if (errVal && errVal.type === "scvError") {
        const scErr = errVal.value;
        if (scErr.type === "sceContract") {
          contractErrorCode = scErr.value;
          raw.push(`Error(Contract, #${contractErrorCode}): ${msg}`);
        } else {
          raw.push(`Error(${scErr.type}): ${msg}`);
        }
      }
    }
  }
  return { contractErrorCode, raw };
}

async function sendSuccessTx(
  signer: Signer,
  label: string,
  op: xdr.Operation,
  classic = false,
): Promise<{ hash: string; txInfo: rpc.Api.GetSuccessfulTransactionResponse }> {
  const acct = await server.getAccount(signer.address);
  const built = new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(120)
    .build();

  let prepared: Transaction;
  if (classic) {
    prepared = built;
  } else {
    const sim = await server.simulateTransaction(built);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`${label} simulation failed: ${sim.error}`);
    }
    prepared = rpc.assembleTransaction(built, sim).build() as Transaction;
  }

  const signed = signer.sign(prepared);
  assertTestnet(signed.networkPassphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`${label} sendTransaction=${sent.status}: ${JSON.stringify(sent.errorResult)}`);
  }
  const polled = await server.pollTransaction(sent.hash, { attempts: 45 });
  const txInfo = await server.getTransaction(sent.hash);
  console.log(
    `[gate] ${label}: tx=${sent.hash} getTransaction=${txInfo.status} ledger=${"ledger" in txInfo ? txInfo.ledger : "n/a"}`,
  );
  if (
    polled.status !== rpc.Api.GetTransactionStatus.SUCCESS ||
    txInfo.status !== rpc.Api.GetTransactionStatus.SUCCESS
  ) {
    throw new Error(`${label} did not succeed: poll=${polled.status} getTransaction=${txInfo.status} (${sent.hash})`);
  }
  return { hash: sent.hash, txInfo };
}

async function sendExpectedFailureTx(
  signer: Signer,
  label: string,
  validTemplateOp: xdr.Operation,
  contractId: string,
  fnName: string,
  fnArgs: xdr.ScVal[],
  expectedContractError: number,
): Promise<{ hash: string; contractErrorCode: number }> {
  const invokeArgs = new xdr.InvokeContractArgs({
    contractAddress: new Address(contractId).toScAddress(),
    functionName: fnName,
    args: fnArgs,
  });
  const sourceAuth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invokeArgs),
      subInvocations: [],
    }),
  });
  const failingOp = Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(invokeArgs),
    auth: [sourceAuth],
  });

  // First simulate the failing op to confirm simulation rejects with the expected contract error.
  const simCheckAcct = await server.getAccount(signer.address);
  const failingSimTx = new TransactionBuilder(simCheckAcct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(failingOp)
    .setTimeout(120)
    .build();
  const failingSim = await server.simulateTransaction(failingSimTx);
  if (!rpc.Api.isSimulationError(failingSim)) {
    throw new Error(`${label}: expected failing simulation, but it succeeded!`);
  }
  console.log(`[gate] ${label} simulation rejected as expected: ${failingSim.error}`);

  // Simulate a valid template call against the same Mandate instance to capture its footprint & resources.
  const templateAcct = await server.getAccount(signer.address);
  const templateTx = new TransactionBuilder(templateAcct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(validTemplateOp)
    .setTimeout(120)
    .build();
  const validSim = await server.simulateTransaction(templateTx);
  if (rpc.Api.isSimulationError(validSim)) {
    throw new Error(`${label} valid template simulation failed: ${validSim.error}`);
  }

  // Bump instructions, read/write bytes, and resource fee so the on-chain tx reaches the contract check
  // rather than failing preflight resource limits.
  const rawData = validSim.transactionData.build();
  const res = rawData.resources;
  const baseResourceFee = BigInt(rawData.resourceFee);
  const bumpedData = new SorobanDataBuilder(rawData)
    .setResources(
      res.instructions + 500_000,
      res.diskReadBytes + 4_000,
      res.writeBytes + 4_000,
    )
    .setResourceFee(baseResourceFee + 150_000n)
    .build();

  // TransactionBuilder mutates Account.sequence, so fetch a fresh Account for the actual tx.
  const submitAcct = await server.getAccount(signer.address);
  const totalFee = (baseResourceFee + 300_000n).toString();
  const onChainFailTx = new TransactionBuilder(submitAcct, {
    fee: totalFee,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(failingOp)
    .setSorobanData(bumpedData)
    .setTimeout(120)
    .build();

  const signed = signer.sign(onChainFailTx);
  assertTestnet(signed.networkPassphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`${label} sendTransaction=${sent.status}: ${JSON.stringify(sent.errorResult)}`);
  }
  await server.pollTransaction(sent.hash, { attempts: 45 });
  const txInfo = await server.getTransaction(sent.hash);
  const rawJson = await fetchRawTxJson(sent.hash);
  const diagXdrs = rawJson.diagnosticEventsXdr ?? rawJson.events?.diagnosticEventsXdr ?? [];
  const { contractErrorCode, raw } = decodeDiagnosticError(diagXdrs);
  console.log(
    `[gate] ${label}: tx=${sent.hash} getTransaction=${txInfo.status} ledger=${"ledger" in txInfo ? txInfo.ledger : "n/a"} contractError=#${contractErrorCode} diag=${JSON.stringify(raw)}`,
  );
  if (txInfo.status !== rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`${label}: expected FAILED on-chain, got ${txInfo.status} (${sent.hash})`);
  }
  if (contractErrorCode !== expectedContractError) {
    throw new Error(
      `${label}: expected contract error #${expectedContractError}, observed #${contractErrorCode} (${sent.hash})`,
    );
  }
  return { hash: sent.hash, contractErrorCode };
}

async function fundFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${await res.text()}`);
  }
}

interface ZenexPosition {
  notional: bigint;
  margin: bigint;
  tokens: bigint;
  unlocks_at: bigint;
  locked_notional: bigint;
  priced_at: bigint;
}

function unwrapEnumName(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  if (Array.isArray(v) && typeof v[0] === "string") return v[0];
  return String(v);
}

async function main(): Promise<void> {
  const deploymentPath = resolve(repoRoot, "deployments/testnet.json");
  const signerFile = JSON.parse(readFileSync(resolve(repoRoot, ".local/report-signer.json"), "utf8"));
  const reportSeed = Uint8Array.from(Buffer.from(signerFile.seedHex, "hex"));

  // Step 1a: Deploy gate mandate via scripts/deploy-mandate.sh (also creates/funds redline-agent if needed).
  console.log("\n--- Step 1: Deploy gate mandate, owner deposit (15 USDC), set_mode Normal ---");
  const deployOut = execFileSync(resolve(repoRoot, "scripts/deploy-mandate.sh"), ["gate"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      OWNER_IDENTITY,
      AGENT_IDENTITY,
      MAX_ORDER_NOTIONAL: (20n * STROOPS).toString(),
      MAX_POSITION_NOTIONAL: (40n * STROOPS).toString(),
      MAX_LEVERAGE_BPS: "50000",
      EXPIRY_OFFSET: "50000",
      HEARTBEAT_LEDGERS: "12",
      UNWIND_BOUNTY: (1_000_000n).toString(), // 0.1 USDC
    },
  }).trim();
  const mandateId = deployOut.split(/\r?\n/).pop()!.trim();

  const deployment = JSON.parse(readFileSync(deploymentPath, "utf8"));
  const feedId = parseFeedId(deployment.feedId);
  const usdcSac: string = deployment.token;
  const marketId: string = deployment.contracts.market;

  const owner = stellarCliSigner(OWNER_IDENTITY);
  const agent = stellarCliSigner(AGENT_IDENTITY);
  console.log(`Gate Mandate: ${mandateId}`);
  console.log(`Owner:        ${owner.address}`);
  console.log(`Agent:        ${agent.address}`);

  const ownerStartBal = await readContract<bigint>(usdcSac, "balance", scAddress(owner.address));
  console.log(`Owner USDC before deposit: ${(Number(ownerStartBal) / 1e7).toFixed(4)} USDC`);

  // Step 1b: Owner deposits 15 USDC.
  const depositAmount = 15n * STROOPS;
  const { hash: txDeposit } = await sendSuccessTx(
    owner,
    "gate.ownerDeposit(15 USDC)",
    new Contract(mandateId).call("deposit", scI128(depositAmount)),
  );

  // Step 1c: Owner sets mode Normal.
  const { hash: txSetModeNormal } = await sendSuccessTx(
    owner,
    "gate.ownerSetMode(Normal)",
    new Contract(mandateId).call("set_mode", scAddress(owner.address), scU32(MODE_NORMAL)),
  );

  // GATE 1: Agent opens a mandate-owned long (10 USDC notional, 3 USDC margin).
  console.log("\n--- GATE 1: Agent opens 10 USDC long (3 USDC margin) via Mandate -> Router -> Market ---");
  const openPrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const { hash: txGateOpen } = await sendSuccessTx(
    agent,
    "gate1.agentOpen(10 USDC @ 3.33x)",
    new Contract(mandateId).call(
      "open",
      scAddress(marketId),
      scBool(true),
      scI128(10n * STROOPS),
      scI128(3n * STROOPS),
      scI128(300_000_000_000_000_000n), // $0.30 max execution price
      scBytes(openPrice.signed),
    ),
  );

  const openRaw = await fetchRawTxJson(txGateOpen);
  const openDiagEvents = (openRaw.diagnosticEventsXdr ?? openRaw.events?.diagnosticEventsXdr ?? []).map(
    decodeEventSummary,
  );
  const hasOpenFillEvent = openDiagEvents.some(
    (e) => e.contractId === marketId && e.topics.some((t) => t === "open_fill"),
  );
  if (!hasOpenFillEvent) {
    throw new Error(`GATE 1: expected market open_fill event in tx ${txGateOpen}`);
  }
  const longPos = await readContract<ZenexPosition>(
    marketId,
    "get_position",
    scAddress(mandateId),
    scBool(true),
  );
  console.log("GATE 1 confirmed open_fill event and position:", {
    notional: Number(longPos.notional) / 1e7,
    margin: Number(longPos.margin) / 1e7,
    unlocks_at: Number(longPos.unlocks_at),
  });
  if (longPos.notional <= 0n) {
    throw new Error("GATE 1: expected positive position notional");
  }

  // GATE 2: Agent open with 50 USDC notional (> 20 USDC cap) -> FAILED on-chain with #7 OrderTooLarge.
  console.log("\n--- GATE 2: Agent over-cap open (50 USDC > 20 USDC) -> FAILED on-chain #7 OrderTooLarge ---");
  const overCapPrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const { hash: txGateOverCapFailed } = await sendExpectedFailureTx(
    agent,
    "gate2.agentOpenOverCap(50 USDC)",
    new Contract(mandateId).call("heartbeat"),
    mandateId,
    "open",
    [
      scAddress(marketId),
      scBool(true),
      scI128(50n * STROOPS),
      scI128(15n * STROOPS),
      scI128(300_000_000_000_000_000n),
      scBytes(overCapPrice.signed),
    ],
    7,
  );

  // GATE 3: Agent tightens mode to ReduceOnly -> SUCCESS; then open -> FAILED on-chain #4 ModeForbids;
  // and agent set_mode(Normal) simulation -> rejected with #5 ModeLoosenByAgent.
  console.log("\n--- GATE 3: Agent tighten to ReduceOnly, open FAILED #4, loosen rejected #5 ---");
  const { hash: txAgentReduceOnly } = await sendSuccessTx(
    agent,
    "gate3.agentSetMode(ReduceOnly)",
    new Contract(mandateId).call("set_mode", scAddress(agent.address), scU32(MODE_REDUCE_ONLY)),
  );

  const reduceOnlyPrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const { hash: txGateReduceOnlyFailed } = await sendExpectedFailureTx(
    agent,
    "gate3.agentOpenInReduceOnly",
    new Contract(mandateId).call("heartbeat"),
    mandateId,
    "open",
    [
      scAddress(marketId),
      scBool(true),
      scI128(10n * STROOPS),
      scI128(3n * STROOPS),
      scI128(300_000_000_000_000_000n),
      scBytes(reduceOnlyPrice.signed),
    ],
    4,
  );

  // Confirm via simulation that agent cannot loosen ReduceOnly -> Normal (#5 ModeLoosenByAgent).
  const loosenAcct = await server.getAccount(agent.address);
  const loosenTx = new TransactionBuilder(loosenAcct, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      new Contract(mandateId).call("set_mode", scAddress(agent.address), scU32(MODE_NORMAL)),
    )
    .setTimeout(60)
    .build();
  const loosenSim = await server.simulateTransaction(loosenTx);
  if (!rpc.Api.isSimulationError(loosenSim) || !loosenSim.error.includes("Error(Contract, #5)")) {
    throw new Error(
      `GATE 3: expected Error(Contract, #5) when agent loosens mode, got: ${JSON.stringify(loosenSim)}`,
    );
  }
  console.log(`[gate] gate3.agentLoosenToNormal simulation rejected as expected: ${loosenSim.error}`);

  // GATE 4: Generate fresh ephemeral stranger, fund via Friendbot + USDC trustline,
  // wait until notional_lock has passed AND unwindable() returns HeartbeatLapsed, then stranger calls unwind.
  console.log("\n--- GATE 4: Ephemeral stranger waits for lock + HeartbeatLapsed, then calls unwind ---");
  const strangerKp = Keypair.random();
  const stranger = keypairSigner(strangerKp);
  console.log(`Ephemeral stranger: ${stranger.address}`);
  await fundFriendbot(stranger.address);
  await sendSuccessTx(
    stranger,
    "gate4.stranger.changeTrust(USDC)",
    Operation.changeTrust({ asset: USDC_ASSET }),
    true,
  );

  const unlocksAt = Number(longPos.unlocks_at);
  while (true) {
    const { sequence, closeTime } = await latestLedgerInfo();
    const rawUnwindable = await readContract<unknown>(mandateId, "unwindable");
    const reason = unwrapEnumName(rawUnwindable);
    const lockPassed = closeTime > unlocksAt;
    if (lockPassed && reason === "HeartbeatLapsed") {
      console.log(
        `Ready to unwind: ledger=${sequence} closeTime=${closeTime} (> unlocks_at=${unlocksAt}), unwindable=${reason}`,
      );
      break;
    }
    console.log(
      `Waiting for unwind conditions: ledger=${sequence} closeTime=${closeTime}/${unlocksAt} unwindable=${reason ?? "None"}...`,
    );
    await new Promise((r) => setTimeout(r, 5_000));
  }

  const ownerBeforeUnwind = await readContract<bigint>(usdcSac, "balance", scAddress(owner.address));
  const strangerBeforeUnwind = await readContract<bigint>(usdcSac, "balance", scAddress(stranger.address));

  const unwindPrice = await buildSignedPrice(feedId, reportSeed, BASE_PRICE, BASE_BID, BASE_ASK);
  const priceMap = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: scAddress(marketId),
      val: scBytes(unwindPrice.signed),
    }),
  ]);
  const { hash: txGateUnwind, txInfo: unwindTxInfo } = await sendSuccessTx(
    stranger,
    "gate4.strangerUnwind",
    new Contract(mandateId).call("unwind", scAddress(stranger.address), priceMap),
  );

  const unwindReturned = unwindTxInfo.returnValue ? (scValToNative(unwindTxInfo.returnValue) as bigint) : null;
  const ownerAfterUnwind = await readContract<bigint>(usdcSac, "balance", scAddress(owner.address));
  const strangerAfterUnwind = await readContract<bigint>(usdcSac, "balance", scAddress(stranger.address));
  const mandateAfterUnwind = await readContract<bigint>(usdcSac, "balance", scAddress(mandateId));
  const finalState = await readContract<{ lifecycle: unknown }>(mandateId, "state");
  const finalLifecycle = unwrapEnumName(finalState.lifecycle);

  let posClosed = false;
  try {
    const afterPos = await readContract<ZenexPosition>(
      marketId,
      "get_position",
      scAddress(mandateId),
      scBool(true),
    );
    posClosed = afterPos.notional === 0n;
  } catch {
    posClosed = true;
  }

  const ownerDelta = ownerAfterUnwind - ownerBeforeUnwind;
  const strangerDelta = strangerAfterUnwind - strangerBeforeUnwind;
  console.log("GATE 4 unwind summary:", {
    unwindReturned: unwindReturned?.toString(),
    ownerBefore: ownerBeforeUnwind.toString(),
    ownerAfter: ownerAfterUnwind.toString(),
    ownerDelta: ownerDelta.toString(),
    strangerBounty: strangerDelta.toString(),
    mandateBalanceAfter: mandateAfterUnwind.toString(),
    lifecycle: finalLifecycle,
    posClosed,
  });

  if (!posClosed) throw new Error("GATE 4: position was not closed");
  if (mandateAfterUnwind !== 0n) throw new Error(`GATE 4: mandate balance not 0 (${mandateAfterUnwind})`);
  if (strangerDelta !== 1_000_000n) throw new Error(`GATE 4: stranger bounty mismatch (${strangerDelta})`);
  if (unwindReturned === null || ownerDelta !== unwindReturned) {
    throw new Error(`GATE 4: owner balance delta (${ownerDelta}) !== unwind return (${unwindReturned})`);
  }
  if (finalLifecycle !== "Unwound") {
    throw new Error(`GATE 4: expected lifecycle Unwound, got ${finalLifecycle}`);
  }

  // Re-read deployments/testnet.json (which deploy-mandate.sh already updated) and merge gate tx hashes.
  const latestDeployment = JSON.parse(readFileSync(deploymentPath, "utf8"));
  latestDeployment.txs = {
    ...latestDeployment.txs,
    mandateGateDeposit: txDeposit,
    mandateGateSetModeNormal: txSetModeNormal,
    mandateGateOpen: txGateOpen,
    mandateGateOverCapFailed: txGateOverCapFailed,
    mandateGateAgentReduceOnly: txAgentReduceOnly,
    mandateGateReduceOnlyFailed: txGateReduceOnlyFailed,
    mandateGateUnwind: txGateUnwind,
  };
  writeFileSync(deploymentPath, JSON.stringify(latestDeployment, null, 2) + "\n");
  console.log(`\nUpdated ${deploymentPath} with verified Mandate gate tx hashes.`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
