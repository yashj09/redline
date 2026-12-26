import { expect, it } from "vitest";
import deployment from "../../../../deployments/testnet.json";
import { LIVE_CHECK_ID, REFUSED_TX } from "./proof";

it("links to the contract and the refused trade in the deployment record", () => {
  expect(LIVE_CHECK_ID).toBe(deployment.mandate.instances.liveCheck);
  expect(REFUSED_TX).toBe(deployment.txs.mandateGateOverCapFailed);
});
