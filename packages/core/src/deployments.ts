import { readFileSync } from "node:fs";
import { StrKey } from "@stellar/stellar-sdk";
import {
  parseContractId,
  parseFeedId,
  type ContractId,
  type FeedId,
  type Venue,
} from "./domain.js";

export interface DeploymentRecord {
  readonly network: string;
  readonly deployedAt: string;
  readonly token: string;
  readonly feedId: string;
  readonly signerPublicKey: string;
  readonly contracts: {
    readonly verifier: string;
    readonly oracle: string;
    readonly treasury: string;
    readonly factory: string;
    readonly market: string;
    readonly vault: string;
    readonly router: string;
    readonly adopter?: string;
  };
  readonly oracleKind: "zenex" | "fallback";
  readonly txs: Record<string, string>;
  readonly mandate?: {
    readonly wasmHash?: string;
    readonly instances?: Record<string, string>;
  };
}

export function loadDeploymentRecord(filePath: string): DeploymentRecord {
  return JSON.parse(readFileSync(filePath, "utf8")) as DeploymentRecord;
}

export function resolveMandateId(
  mandateRef: string | undefined,
  deployment: DeploymentRecord,
): ContractId {
  if (!mandateRef) {
    const instances = deployment.mandate?.instances ?? {};
    const names = Object.keys(instances);
    if (names.length === 1 && names[0] && instances[names[0]]) {
      return parseContractId(instances[names[0]]!);
    }
    throw new Error(
      `Specify --mandate <name or C... id>. Known instances: ${names.join(", ") || "(none)"}`,
    );
  }
  if (StrKey.isValidContract(mandateRef)) {
    return parseContractId(mandateRef);
  }
  const byName = deployment.mandate?.instances?.[mandateRef];
  if (byName) {
    return parseContractId(byName);
  }
  const known = Object.keys(deployment.mandate?.instances ?? {});
  throw new Error(
    `Unknown mandate "${mandateRef}". Known instances in deployments/${deployment.network}.json: ${known.join(", ") || "(none)"}`,
  );
}

export function defaultPerpVenueFromDeployment(deployment: DeploymentRecord): Extract<Venue, { kind: "perp" }> {
  return {
    kind: "perp",
    market: parseContractId(deployment.contracts.market),
    feedId: parseFeedId(deployment.feedId),
    symbol: "XLM-USD",
  };
}

export function perpMetadataFromDeployment(
  deployment: DeploymentRecord,
): Record<string, { feedId: FeedId; symbol: string }> {
  const venue = defaultPerpVenueFromDeployment(deployment);
  return {
    [venue.market]: {
      feedId: venue.feedId,
      symbol: venue.symbol,
    },
  };
}
