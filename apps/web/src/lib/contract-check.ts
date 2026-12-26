import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import deployment from "../../../../deployments/testnet.json";

const RPC_URL = "https://soroban-testnet.stellar.org";
const TIMEOUT_MS = 8_000;
const PRICE_BOUND = 300_000_000_000_000_000n; // 0.30 USD, far above XLM
const LEVERAGE = 2n;

// Simulation needs a source account, but not a funded one. This is the all-zero key.
const ANONYMOUS = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const ORDER_TOO_LARGE = 7;

/** A Mandate kept open on testnet with a 20 USDC trade limit, so anyone can ask it. */
export const LIVE_CHECK = {
  mandate: deployment.mandate.instances.liveCheck,
  maxOrder: 200_000_000n,
  contractUrl: `https://stellar.expert/explorer/testnet/contract/${deployment.mandate.instances.liveCheck}`,
  submittedRefusalUrl: `https://stellar.expert/explorer/testnet/tx/${deployment.txs.mandateGateOverCapFailed}`,
} as const;

export type ContractAnswer =
  /** Error #7, OrderTooLarge. */
  | { readonly kind: "refused"; readonly ledger: number; readonly elapsedMs: number }
  /** Every limit passed. The call then stops at the signed price, which a visitor does not have. */
  | { readonly kind: "within-limits"; readonly ledger: number; readonly elapsedMs: number }
  | { readonly kind: "unavailable"; readonly reason: string };

interface SimulationResult {
  readonly latestLedger: number;
  readonly error?: string;
  readonly eventsJson?: readonly unknown[];
}

function buildOpen(notional: bigint): string {
  const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
  return new TransactionBuilder(new Account(ANONYMOUS, "0"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      new Contract(LIVE_CHECK.mandate).call(
        "open",
        new Address(deployment.contracts.market).toScVal(),
        xdr.ScVal.scvBool(true),
        i128(notional),
        i128(notional / LEVERAGE),
        i128(PRICE_BOUND),
        nativeToScVal(new Uint8Array(8), { type: "bytes" }),
      ),
    )
    .setTimeout(60)
    .build()
    .toXDR();
}

/** The Mandate calls the Router only after every limit check has passed. */
export function interpretSimulation(result: SimulationResult, elapsedMs: number): ContractAnswer {
  const answer = { ledger: result.latestLedger, elapsedMs };
  const passedLimits = JSON.stringify(result.eventsJson ?? []).includes(
    `"contract_id":"${deployment.contracts.router}"`,
  );
  if (passedLimits) return { kind: "within-limits", ...answer };

  const code = Number(/Error\(Contract, #(\d+)\)/.exec(result.error ?? "")?.[1]);
  if (code === ORDER_TOO_LARGE) return { kind: "refused", ...answer };
  return { kind: "unavailable", reason: "The contract gave an unexpected answer" };
}

/** Asks the deployed Mandate to open a trade. Simulated by an RPC node: no wallet, nothing submitted. */
export async function askContract(notional: bigint): Promise<ContractAnswer> {
  const startedAt = performance.now();
  try {
    const response = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "simulateTransaction",
        params: { transaction: buildOpen(notional), xdrFormat: "json" },
      }),
    });
    if (!response.ok) return { kind: "unavailable", reason: `Stellar testnet returned HTTP ${response.status}` };
    const { result } = (await response.json()) as { result?: SimulationResult };
    if (!result) return { kind: "unavailable", reason: "Stellar testnet rejected the request" };
    return interpretSimulation(result, Math.round(performance.now() - startedAt));
  } catch {
    return { kind: "unavailable", reason: "Could not reach Stellar testnet" };
  }
}
