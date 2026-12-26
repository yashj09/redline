import deployment from "../../../../../deployments/testnet.json";
import { txExplorerUrl } from "../../lib/units";
import type { TxHash } from "../../lib/wire";

const { txs } = deployment;

export interface Proof {
  readonly hash: string;
  readonly url: string;
  readonly title: string;
  readonly detail: string;
  readonly failed: boolean;
}

const proof = (hash: string, title: string, detail: string, failed = false): Proof => ({
  hash, url: txExplorerUrl(hash as TxHash), title, detail, failed,
});

export const PROOFS: readonly Proof[] = [
  proof(
    txs.mandateGateOverCapFailed,
    "Asked for $50 against a $20 limit. Refused.",
    "The contract stopped it, so no money moved.",
    true,
  ),
  proof(txs.day3RerunOpen, "The agent opens a trade inside its limit.", "The contract checked the size, then let it through."),
  proof(
    txs.mandateGateReduceOnlyFailed,
    "A new trade, refused while closing only.",
    "After the brake, the agent can sell but not buy.",
    true,
  ),
  proof(
    txs.mandateGateUnwind,
    "A stranger closes a dead agent\u2019s account.",
    "The money went back to the owner. The stranger got the small fee.",
  ),
];
