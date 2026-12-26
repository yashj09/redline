import { describe, expect, it, vi } from "vitest";
import deployment from "../../../../deployments/testnet.json";
import { LIVE_CHECK, askContract, interpretSimulation } from "./contract-check";

const diagnostic = (contractId: string) => ({ event: { contract_id: contractId, type: "diagnostic" } });
const { mandate } = LIVE_CHECK;
const { router } = deployment.contracts;

describe("interpretSimulation", () => {
  it("reports a refusal only for the Mandate's own size error", () => {
    const result = {
      latestLedger: 100,
      error: "HostError: Error(Contract, #7)\n",
      eventsJson: [diagnostic(mandate)],
    };
    expect(interpretSimulation(result, 550)).toEqual({ kind: "refused", ledger: 100, elapsedMs: 550 });
  });

  it("treats a call that reached the Router as inside the limits, whatever failed later", () => {
    const eventsJson = [diagnostic(mandate), diagnostic(router)];
    for (const error of ["HostError: Error(Contract, #1)", "HostError: Error(Contract, #7)"]) {
      expect(interpretSimulation({ latestLedger: 100, error, eventsJson }, 1).kind).toBe("within-limits");
    }
  });

  it("never turns another failure into a verdict", () => {
    const errors = ["HostError: Error(Contract, #4)", "HostError: Error(WasmVm, MissingValue)", undefined];
    for (const error of errors) {
      expect(interpretSimulation({ latestLedger: 100, error }, 1).kind).toBe("unavailable");
    }
  });
});

describe("askContract", () => {
  it("says it could not ask when testnet is unreachable or failing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await askContract(500_000_000n)).toMatchObject({ kind: "unavailable" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));
    expect(await askContract(500_000_000n)).toMatchObject({ kind: "unavailable" });
    vi.unstubAllGlobals();
  });
});
