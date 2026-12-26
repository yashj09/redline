import deployment from "../../../../deployments/testnet.json";

const EXPLORER = "https://stellar.expert/explorer/testnet";
const { txs } = deployment;

export const REPO_URL = "https://github.com/yashj09/redline";
/** The contract the stage asks. It is kept open on testnet with a 20 USDC trade limit. */
export const LIVE_CHECK_ID = deployment.mandate.instances.liveCheck;
export const CHECKED_CONTRACT_URL = `${EXPLORER}/contract/${LIVE_CHECK_ID}`;
export const REFUSED_TX_URL = `${EXPLORER}/tx/${txs.mandateGateOverCapFailed}`;

export interface Proof {
  readonly hash: string;
  readonly url: string;
  readonly title: string;
  readonly detail: string;
  readonly failed: boolean;
}

const proof = (hash: string, title: string, detail: string, failed = false): Proof => ({
  hash,
  url: `${EXPLORER}/tx/${hash}`,
  title,
  detail,
  failed,
});

export const PROOFS: readonly Proof[] = [
  proof(
    txs.mandateGateOverCapFailed,
    "Asked for $50 against a $20 limit. Refused.",
    "The explorer marks it failed because the contract stopped it. No money moved.",
    true,
  ),
  proof(
    txs.day3RerunOpen,
    "The agent opens a trade inside its limit.",
    "The contract checked the size, then let it through.",
  ),
  proof(
    txs.mandateGateReduceOnlyFailed,
    "A new trade, refused while closing only.",
    "It failed on purpose. After the brake, the agent can sell but not buy.",
    true,
  ),
  proof(
    txs.mandateGateUnwind,
    "A stranger closes a dead agent\u2019s account.",
    "The money went back to the owner. The stranger got the small fee.",
  ),
];
