import type { ContractId, TxHash } from "./wire";
import { contractExplorerUrl, txExplorerUrl } from "./units";

export const REPO_URL = "https://github.com/yashj09/redline";

/**
 * The contract the prompt asks. It is kept open on testnet with a 20 USDC trade limit. The deployment record holds it
 * too, but the first paint does not wait for a hundred transactions to say two.
 */
export const LIVE_CHECK_ID = "CCUACMP65DNFHROTFPMYMYXBML4RGYV4QPXWOQEQJUM4MQ4SYBKK456Q" as ContractId;
/** It asked for $50 against that limit, and failed. */
export const REFUSED_TX = "ba0c8546510f73c5cabc75d4da58e7e6810f42faf81a2592cb51ccf40f903394" as TxHash;

export const CHECKED_CONTRACT_URL = contractExplorerUrl(LIVE_CHECK_ID);
export const REFUSED_TX_URL = txExplorerUrl(REFUSED_TX);
