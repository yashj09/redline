import type { ContractId, Price18, TokenAmount, TxHash } from "./wire";

export function price18ToNumber(price: Price18): number {
  return Number(price) / 1e18;
}

export function tokenAmountToNumber(amount: TokenAmount): number {
  return Number(amount) / 1e7;
}

/** Enough of an address to recognise it. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}\u2026${address.slice(-4)}`;
}

export function contractExplorerUrl(contractId: ContractId): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function txExplorerUrl(hash: TxHash): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}
