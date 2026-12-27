// RPC simulation, keystore signer, and submission helpers adapted from Portage (MIT).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  Account,
  Address as SdkAddress,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  hash as stellarHash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  parseAccountId,
  parseContractId,
  parseLedgerSeq,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  type AccountId,
  type Address,
  type ContractId,
  type LedgerSeq,
  type PriceTick,
  type TokenAmount,
  type TxHash,
  type UnixSeconds,
} from "./domain.js";
import { encodeReport, reportAt, signReport } from "./report.js";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_USDC_ISSUER = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
export const TESTNET_USDC_ASSET = new Asset("USDC", TESTNET_USDC_ISSUER);
export const STROOPS = 10_000_000n;
export const MAX_I128 = (1n << 127n) - 1n;

export const MANDATE_ERROR_NAMES: Readonly<Record<number, string>> = {
  1: "NotOwner",
  2: "NotAgent",
  3: "NotActive",
  4: "ModeForbids",
  5: "ModeLoosenByAgent",
  6: "VenueNotAllowed",
  7: "OrderTooLarge",
  8: "LeverageTooHigh",
  9: "PositionTooLarge",
  10: "Expired",
  11: "NotUnwindable",
  12: "InvalidLimits",
  13: "MissingPrice",
  14: "InsufficientBalance",
  15: "VenueInUse",
  16: "LoanExists",
  17: "NoLoan",
  18: "RefinanceIncomplete",
  19: "UnsupportedLoan",
  20: "DebtAboveLimit",
};

export const ZENEX_ERROR_NAMES: Readonly<Record<number, string>> = {
  713: "InsufficientMargin",
  714: "UtilizationExceeded",
  720: "PositionNotFound",
  721: "NotionalLocked",
  722: "NotLiquidatable",
  731: "OrderExpired",
  740: "StalePrice",
  741: "PriceBoundExceeded",
};

/** Codes from Stellar's built-in token contract. They reuse the Mandate's numbers with other meanings. */
const TOKEN_ERROR_NAMES: Readonly<Record<number, string>> = {
  10: "not enough balance",
  11: "account is not authorized",
  13: "no trustline",
};

const TOKEN_CONTRACTS: ReadonlySet<string> = new Set(
  [TESTNET_USDC_ASSET, Asset.native()].map((asset) => asset.contractId(Networks.TESTNET)),
);

export function formatContractError(code: number): string {
  const name = MANDATE_ERROR_NAMES[code] ?? ZENEX_ERROR_NAMES[code];
  return name ? `#${code} ${name}` : `#${code}`;
}

function formatTokenError(code: number): string {
  return `token contract #${code}: ${TOKEN_ERROR_NAMES[code] ?? "transfer refused"}`;
}

/**
 * The code raised by the token contract, or null when another contract raised the error.
 * A caller re-raises the error of the contract it called, so the first error event is the origin.
 */
export function tokenErrorCode(events: readonly xdr.DiagnosticEvent[]): number | null {
  for (const { event } of events) {
    const [topic, error] = event.body.value.topics;
    if (topic?.type !== "scvSymbol" || topic.value.toString() !== "error") continue;
    if (error?.type !== "scvError" || error.value.type !== "sceContract") return null;
    const raisedBy = event.contractId?.toJson();
    return typeof raisedBy === "string" && TOKEN_CONTRACTS.has(raisedBy) ? error.value.value : null;
  }
  return null;
}

export function extractContractErrorCode(message: string): number | null {
  const match = message.match(/Error\(Contract,\s*#(\d+)\)/);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function decodeDiagnosticContractError(diagEventsXdr: readonly string[]): {
  contractErrorCode: number | null;
  details: string[];
} {
  const details: string[] = [];
  const events: xdr.DiagnosticEvent[] = [];
  let contractErrorCode: number | null = null;
  for (const b64 of diagEventsXdr) {
    try {
      const diag = xdr.DiagnosticEvent.fromXDR(b64, "base64");
      events.push(diag);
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
            details.push(`Error(Contract, ${formatContractError(contractErrorCode)}): ${msg}`);
          } else {
            details.push(`Error(${scErr.type}): ${msg}`);
          }
        }
      }
    } catch {
      // Ignore unparseable diagnostic events.
    }
  }
  const tokenCode = tokenErrorCode(events);
  if (tokenCode !== null) return { contractErrorCode: null, details: [formatTokenError(tokenCode)] };
  return { contractErrorCode, details };
}

export class SimulationError extends Error {
  /** A Mandate or venue code. Null when the token contract refused: see `tokenErrorCode`. */
  readonly contractErrorCode: number | null;
  readonly tokenErrorCode: number | null;
  readonly rawSimulationError: string;

  constructor(message: string, rawSimulationError: string, tokenCode: number | null = null) {
    super(message);
    this.name = "SimulationError";
    this.rawSimulationError = rawSimulationError;
    this.tokenErrorCode = tokenCode;
    this.contractErrorCode = tokenCode === null ? extractContractErrorCode(rawSimulationError) : null;
  }
}

function simulationFailure(what: string, sim: rpc.Api.SimulateTransactionErrorResponse): SimulationError {
  const tokenCode = tokenErrorCode(sim.events);
  const code = extractContractErrorCode(sim.error);
  const named = tokenCode !== null ? formatTokenError(tokenCode) : code !== null ? formatContractError(code) : null;
  return new SimulationError(`${what} failed${named ? ` (${named})` : ""}: ${sim.error}`, sim.error, tokenCode);
}

export class RpcHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "RpcHttpError";
    this.status = status;
  }
}

export class TransientRpcError extends Error {
  override readonly name: string = "TransientRpcError";
}

/** The network never said what became of a transaction. It may have landed, so sending another one could do it twice. */
export class OutcomeUnknownError extends TransientRpcError {
  override readonly name = "OutcomeUnknownError";

  constructor(readonly txHash: TxHash) {
    super(`Transaction outcome unknown: Stellar did not say what became of ${txHash}`);
  }
}

export interface Signer {
  readonly address: AccountId;
  sign(tx: Transaction): Transaction;
}

export function keypairSigner(kp: Keypair): Signer {
  return {
    address: parseAccountId(kp.publicKey()),
    sign(tx) {
      tx.sign(kp);
      return tx;
    },
  };
}

export function createEphemeralSigner(): Signer {
  return keypairSigner(Keypair.random());
}

export function stellarCliSigner(identity: string, network = "testnet"): Signer {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(identity) || /^S[A-Z2-7]{55}$/.test(identity)) {
    throw new TypeError("Pass a stellar-cli keystore alias, not a raw secret key");
  }
  const address = parseAccountId(
    execFileSync("stellar", ["keys", "address", identity], { encoding: "utf8" }).trim(),
  );
  return {
    address,
    sign(tx) {
      const signedXdr = execFileSync(
        "stellar",
        ["tx", "sign", "--network", network, "--sign-with-key", identity],
        { input: tx.toXDR(), encoding: "utf8" },
      ).trim();
      return TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET) as Transaction;
    },
  };
}

export const scAddress = (id: string): xdr.ScVal => new SdkAddress(id).toScVal();
export const scI128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: "i128" });
export const scU32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: "u32" });
export const scBool = (value: boolean): xdr.ScVal => xdr.ScVal.scvBool(value);
export const scBytes = (bytes: Uint8Array): xdr.ScVal => xdr.ScVal.scvBytes(Buffer.from(bytes));
export const scSymbol = (sym: string): xdr.ScVal => xdr.ScVal.scvSymbol(sym);
export const scStruct = (fields: Record<string, xdr.ScVal>): xdr.ScVal =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key]! })),
  );

export function deriveContractId(
  deployer: AccountId,
  salt: Uint8Array,
  networkPassphrase: string = Networks.TESTNET,
): ContractId {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: stellarHash(Buffer.from(networkPassphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new SdkAddress(deployer).toScAddress(),
          salt,
        }),
      ),
    }),
  );
  return parseContractId(StrKey.encodeContract(stellarHash(preimage.toXDR())));
}

const FRIENDBOT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000];

export async function fundFriendbot(publicKey: AccountId): Promise<void> {
  const url = `${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`;
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(url).catch((err: unknown) => err as Error);
    if (res instanceof Response && res.ok) return;

    const detail = res instanceof Response ? `${res.status} ${await res.text()}` : res.message;
    // A failed request may still have funded the account.
    if (/already funded/i.test(detail)) return;

    const delay = FRIENDBOT_RETRY_DELAYS_MS[attempt];
    const retryable = !(res instanceof Response) || res.status === 429 || res.status >= 500;
    if (!retryable || delay === undefined) {
      throw new Error(`Friendbot failed for ${publicKey}: ${detail}`);
    }
    await new Promise((r) => setTimeout(r, delay));
  }
}

export function loadReportSignerSeed(filePath: string): Uint8Array {
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { seedHex?: string };
  if (!parsed.seedHex || !/^[0-9a-f]{64}$/i.test(parsed.seedHex)) {
    throw new Error(`Invalid report signer file at ${filePath}`);
  }
  return Uint8Array.from(Buffer.from(parsed.seedHex, "hex"));
}

/** Long enough for someone to sign in a wallet. */
const WALLET_SECONDS = 120;
/** A key held here signs at once. Until its transaction is settled, the same key cannot send the next check-in. */
const SIGNED_HERE_SECONDS = 45;
const POLL_MS = 1_000;
/** How long after its time bound the network gets to say that a transaction did not land. */
const GRACE_SECONDS = 30;

type Settled = rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse;

export interface TxSubmissionResult {
  readonly txHash: TxHash;
  readonly status: "SUCCESS" | "FAILED";
  readonly ledger?: LedgerSeq;
  readonly returnValue?: unknown;
  readonly events?: readonly xdr.ContractEvent[];
  readonly contractErrorCode?: number;
  readonly error?: string;
}

export interface RawGetTransactionResult {
  readonly status: string;
  readonly ledger?: number;
  readonly diagnosticEventsXdr?: string[];
  readonly events?: {
    readonly contractEventsXdr?: string[][];
    readonly diagnosticEventsXdr?: string[];
  };
}

export interface StellarClientOptions {
  readonly rpcUrl?: string;
  readonly networkPassphrase?: string;
}

export function assertTestnet(passphrase: string): void {
  if (passphrase !== Networks.TESTNET) throw new Error("Submission is restricted to testnet");
}

export class StellarClient {
  readonly rpcUrl: string;
  readonly networkPassphrase: string;
  readonly server: rpc.Server;
  private readonly signerLocks = new Map<AccountId, Promise<void>>();

  constructor(options: StellarClientOptions = {}) {
    this.rpcUrl = options.rpcUrl ?? TESTNET_RPC_URL;
    this.networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;
    this.server = new rpc.Server(this.rpcUrl);
  }

  private async withSignerLock<T>(address: AccountId, fn: () => Promise<T>): Promise<T> {
    const prev = this.signerLocks.get(address) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    this.signerLocks.set(address, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.signerLocks.get(address) === tail) {
        this.signerLocks.delete(address);
      }
    }
  }

  async latestLedger(): Promise<{ sequence: LedgerSeq; closeTime: UnixSeconds }> {
    const latest = await this.server.getLatestLedger();
    const ledgers = await this.server.getLedgers({
      startLedger: latest.sequence,
      pagination: { limit: 1 },
    });
    const first = ledgers.ledgers[0];
    if (!first) {
      throw new TransientRpcError(
        `Could not fetch ledger close time for sequence ${latest.sequence}`,
      );
    }
    return {
      sequence: parseLedgerSeq(latest.sequence),
      closeTime: parseUnixSeconds(Number(first.ledgerCloseTime)),
    };
  }

  async buildSignedPriceReport(
    tick: PriceTick,
    seed: Uint8Array,
  ): Promise<{ signed: Uint8Array; closeTime: UnixSeconds }> {
    const { closeTime } = await this.latestLedger();
    const body = encodeReport(reportAt(tick, closeTime));
    return {
      signed: signReport(body, seed),
      closeTime,
    };
  }

  async readContract<T>(contractId: ContractId, method: string, ...args: xdr.ScVal[]): Promise<T> {
    const dummy = Keypair.random().publicKey();
    const tx = new TransactionBuilder(new Account(dummy, "0"), {
      fee: "1000",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw simulationFailure(`Simulate ${contractId}.${method}`, sim);
    }
    if (!sim.result) {
      throw new Error(`Simulate ${contractId}.${method} returned no result`);
    }
    return scValToNative(sim.result.retval) as T;
  }

  async tokenBalance(tokenId: ContractId, holder: Address): Promise<TokenAmount> {
    const raw = await this.readContract<bigint>(tokenId, "balance", scAddress(holder));
    return parseTokenAmount(raw);
  }

  async fetchRawTransaction(hash: TxHash): Promise<RawGetTransactionResult> {
    const res = await fetch(this.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } }),
    });
    if (!res.ok) {
      throw new RpcHttpError(res.status, `RPC getTransaction HTTP ${res.status} for ${hash}`);
    }
    const json = (await res.json()) as { result: RawGetTransactionResult };
    return json.result;
  }

  async submitOperation(
    signer: Signer,
    op: xdr.Operation,
    opts: {
      classic?: boolean;
      fee?: string;
      sorobanData?: xdr.SorobanTransactionData;
    } = {},
  ): Promise<TxSubmissionResult> {
    assertTestnet(this.networkPassphrase);
    // Serialize per-account submissions so independent heartbeat and trading loops never race on sequence numbers.
    return this.withSignerLock(signer.address, () => this.submitOperationUnlocked(signer, op, opts));
  }

  private async submitOperationUnlocked(
    signer: Signer,
    op: xdr.Operation,
    opts: {
      classic?: boolean;
      fee?: string;
      sorobanData?: xdr.SorobanTransactionData;
    } = {},
  ): Promise<TxSubmissionResult> {
    const attemptOnce = async (): Promise<TxSubmissionResult> => {
      const acct = await this.server.getAccount(signer.address);
      const builder = new TransactionBuilder(acct, {
        fee: opts.fee ?? "100000",
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(op)
        .setTimeout(SIGNED_HERE_SECONDS);
      if (opts.sorobanData) {
        builder.setSorobanData(opts.sorobanData);
      }
      const built = builder.build();

      let prepared: Transaction;
      if (opts.classic) {
        prepared = built;
      } else {
        const sim = await this.server.simulateTransaction(built);
        if (rpc.Api.isSimulationError(sim)) {
          throw simulationFailure("Transaction simulation", sim);
        }
        prepared = rpc.assembleTransaction(built, sim).build() as Transaction;
      }

      const signed = signer.sign(prepared);
      return this.sendAndSettle(signed);
    };

    const first = await attemptOnce();
    // Blend skips writing EmisData if simulated in the same ledger timestamp as a prior Blend tx,
    // causing a footprint miss when the tx lands on the next ledger; one fresh re-simulation resolves it.
    if (
      !opts.classic &&
      first.status === "FAILED" &&
      first.error?.includes("outside of the footprint")
    ) {
      return attemptOnce();
    }
    return first;
  }

  private async sendAndSettle(signed: Transaction): Promise<TxSubmissionResult> {
    assertTestnet(this.networkPassphrase);
    assertTestnet(signed.networkPassphrase);
    const txHash = parseTxHash(Buffer.from(signed.hash()).toString("hex"));
    const settled = await this.settle(signed, txHash);
    if ("refused" in settled) return { txHash, status: "FAILED", error: settled.refused };
    const { polled } = settled;
    if (!polled) return { txHash, status: "FAILED", error: "Transaction NOT_FOUND: its time ran out before a ledger took it" };
    const ledger = parseLedgerSeq(polled.ledger);

    if (polled.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      const returnValue = polled.returnValue ? scValToNative(polled.returnValue) : undefined;
      return {
        txHash,
        status: "SUCCESS",
        ledger,
        returnValue,
        events: polled.events.contractEventsXdr.flat(),
      };
    }

    const rawTx = await this.fetchRawTransaction(txHash);
    const diagXdrs = rawTx.diagnosticEventsXdr ?? rawTx.events?.diagnosticEventsXdr ?? [];
    const { contractErrorCode, details } = decodeDiagnosticContractError(diagXdrs);
    const error =
      contractErrorCode !== null
        ? `Contract error ${formatContractError(contractErrorCode)}${details.length > 0 ? `: ${details.join("; ")}` : ""}`
        : `Transaction ${polled.status}${details.length > 0 ? `: ${details.join("; ")}` : ""}`;

    return {
      txHash,
      status: "FAILED",
      ledger,
      contractErrorCode: contractErrorCode ?? undefined,
      error,
    };
  }

  /**
   * Sends a transaction and waits until its outcome is final. One that has not landed still can until its time bound, so
   * only a ledger that closed after that proves it never will. The same signed transaction can land only once, so it is
   * safe to send it again when the reply was lost.
   */
  private async settle(signed: Transaction, txHash: TxHash): Promise<{ readonly refused: string } | { readonly polled: Settled | null }> {
    const bound = Number(signed.timeBounds?.maxTime ?? 0);
    const giveUpAt = (bound || Date.now() / 1_000 + WALLET_SECONDS) + GRACE_SECONDS;
    let sent = false;
    let lostReply = false;
    for (;;) {
      if (!sent) {
        const reply = await this.server.sendTransaction(signed).catch(() => null);
        const taken = reply?.status === "PENDING" || reply?.status === "DUPLICATE";
        if (reply && !taken && !lostReply) {
          return { refused: `sendTransaction=${reply.status}: ${reply.errorResult?.result.type ?? "unknown"}` };
        }
        // A copy whose reply was lost may be what makes the next one a refusal. The ledger knows.
        sent = reply !== null && reply.status !== "TRY_AGAIN_LATER";
        lostReply ||= reply === null;
      }
      const polled = await this.server.getTransaction(txHash).catch(() => null);
      if (polled && polled.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return { polled };
      if (polled && bound > 0 && polled.latestLedgerCloseTime > bound) return { polled: null };
      if (Date.now() / 1_000 > giveUpAt) throw new OutcomeUnknownError(txHash);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  async prepareOperationXdr(
    sourceAddress: AccountId,
    op: xdr.Operation,
    opts: { classic?: boolean; fee?: string } = {},
  ): Promise<string> {
    const acct = await this.server.getAccount(sourceAddress);
    const built = new TransactionBuilder(acct, {
      fee: opts.fee ?? "100000",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(WALLET_SECONDS)
      .build();

    if (opts.classic) {
      return built.toXDR();
    }
    const sim = await this.server.simulateTransaction(built);
    if (rpc.Api.isSimulationError(sim)) {
      throw simulationFailure("Transaction simulation", sim);
    }
    const prepared = rpc.assembleTransaction(built, sim).build() as Transaction;
    return prepared.toXDR();
  }

  async submitSignedXdr(signedXdr: string): Promise<TxSubmissionResult> {
    assertTestnet(this.networkPassphrase);
    const parsed = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase) as Transaction;
    const source = parseAccountId(parsed.source);
    return this.withSignerLock(source, () => this.sendAndSettle(parsed));
  }

  async landFailingInvocation(
    signer: Signer,
    opts: {
      readonly validTemplateOp: xdr.Operation;
      readonly contractId: ContractId;
      readonly fnName: string;
      readonly fnArgs: xdr.ScVal[];
    },
  ): Promise<TxSubmissionResult> {
    assertTestnet(this.networkPassphrase);
    return this.withSignerLock(signer.address, async () => {
      const invokeArgs = new xdr.InvokeContractArgs({
        contractAddress: new SdkAddress(opts.contractId).toScAddress(),
        functionName: opts.fnName,
        args: opts.fnArgs,
      });
      const sourceAuth = new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invokeArgs),
          subInvocations: [],
        }),
      });
      const targetOp = Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(invokeArgs),
        auth: [sourceAuth],
      });

      const simCheckAcct = await this.server.getAccount(signer.address);
      const targetSimTx = new TransactionBuilder(simCheckAcct, {
        fee: "100000",
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(targetOp)
        .setTimeout(SIGNED_HERE_SECONDS)
        .build();
      const targetSim = await this.server.simulateTransaction(targetSimTx);
      if (!rpc.Api.isSimulationError(targetSim)) {
        const prepared = rpc.assembleTransaction(targetSimTx, targetSim).build() as Transaction;
        const signed = signer.sign(prepared);
        return this.sendAndSettle(signed);
      }

      // Borrow footprint & resources from a cheap valid call on the same contract, then bump
      // them so the on-chain tx reaches the contract check instead of failing preflight limits.
      const templateAcct = await this.server.getAccount(signer.address);
      const templateTx = new TransactionBuilder(templateAcct, {
        fee: "100000",
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(opts.validTemplateOp)
        .setTimeout(SIGNED_HERE_SECONDS)
        .build();
      const validSim = await this.server.simulateTransaction(templateTx);
      if (rpc.Api.isSimulationError(validSim)) {
        throw new SimulationError(
          `Template simulation failed while preparing unchecked invocation: ${validSim.error}`,
          validSim.error,
        );
      }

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

      const submitAcct = await this.server.getAccount(signer.address);
      const totalFee = (baseResourceFee + 300_000n).toString();
      const onChainTx = new TransactionBuilder(submitAcct, {
        fee: totalFee,
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(targetOp)
        .setSorobanData(bumpedData)
        .setTimeout(SIGNED_HERE_SECONDS)
        .build();

      const signed = signer.sign(onChainTx);
      return this.sendAndSettle(signed);
    });
  }

  async ensureTrustline(
    signer: Signer,
    asset: Asset = TESTNET_USDC_ASSET,
  ): Promise<TxSubmissionResult> {
    return this.submitOperation(signer, Operation.changeTrust({ asset }), { classic: true });
  }
}

export function txExplorerUrl(txHash: TxHash): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}
