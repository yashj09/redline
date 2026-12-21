import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";

let initialized = false;

function ensureKit(): void {
  if (initialized) return;
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    modules: defaultModules(),
  });
  initialized = true;
}

export async function connectStellarWallet(): Promise<string> {
  ensureKit();
  const { address } = await StellarWalletsKit.authModal();
  return address;
}

export async function signStellarXdr(xdr: string, address: string): Promise<string> {
  ensureKit();
  const { signedTxXdr } = await StellarWalletsKit.signTransaction(xdr, {
    networkPassphrase: Networks.TESTNET,
    address,
  });
  return signedTxXdr;
}
