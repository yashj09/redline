import { Account, Contract, Networks, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { parseContractId, type ContractId } from "./domain.js";
import { RpcHttpError, TESTNET_RPC_URL } from "./stellar.js";

export const MAINNET_MARKET = parseContractId("CCFAGINF6GMNNPIHXDIUM6KOSDMTKIU5J67O5Y75MGOJAYVOVHYUP5ZB");
const READ_METHODS = ["simulateTransaction", "getLatestLedger", "getLedgerEntries", "getEvents"] as const;
type ReadMethod = typeof READ_METHODS[number];

export class ReadOnlyRpc {
  constructor(
    private readonly network: "mainnet" | "testnet" = "mainnet",
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async request(method: ReadMethod, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!READ_METHODS.includes(method)) throw new Error(`Read-only RPC rejected ${method}`);
    const url = this.network === "mainnet" ? "https://mainnet.sorobanrpc.com" : TESTNET_RPC_URL;
    const response = await this.fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(4000),
      redirect: "error",
    });
    if (!response.ok) throw new RpcHttpError(response.status, `RPC ${method} returned ${response.status}`);
    const { error, result } = await response.json() as { error?: { message: string }; result?: unknown };
    if (error) throw new Error(error.message);
    return result;
  }

  async simulate(market: ContractId, getter: "get_config" | "get_market_data") {
    // Simulation needs a source address, but no account lookup or key material.
    const account = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET,
    }).addOperation(new Contract(market).call(getter)).setTimeout(0).build();
    const result = await this.request("simulateTransaction", { transaction: tx.toXDR() }) as {
      error?: string; results?: { xdr: string }[];
    };
    const value = result.results?.[0]?.xdr;
    if (!value || result.error) throw new Error(result.error ?? `No return value for ${getter}`);
    return scValToNative(xdr.ScVal.fromXDR(value, "base64"));
  }
}
