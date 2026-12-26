import {
  parseConsoleState,
  parseDecisionView,
  tokenAmountToNumber,
  type ConsoleState,
  type ContractId,
  type DecisionView,
} from "@/lib/wire";
import type { Payout } from "@/stage/machine";

export type EngineNews =
  | { readonly state: ConsoleState; readonly decision?: undefined }
  | { readonly state?: undefined; readonly decision: DecisionView };

/** Everything the stage needs from the practice Agent. */
export interface AgentLink {
  start(): Promise<{ readonly mandate: ContractId; readonly state: ConsoleState }>;
  crash(): Promise<void>;
  kill(mandate: ContractId): Promise<void>;
  restart(mandate: ContractId): Promise<void>;
  close(mandate: ContractId): Promise<Payout>;
  follow(onNews: (news: EngineNews) => void): () => void;
}

/** Loads the engine and its client. In the hosted build this is most of the site's code. */
export async function openAgentLink(): Promise<AgentLink> {
  const [api, { openAgentEvents }] = await Promise.all([import("@/lib/api"), import("@/lib/transport")]);

  return {
    start: api.startDemoApi,
    crash: () => api.setScenarioApi("crash"),
    async kill(mandate) {
      await api.setHeartbeatApi(false, mandate);
      await api.stopAgentApi(mandate);
    },
    async restart(mandate) {
      const { owner } = await api.fetchConsoleState();
      if (!owner) throw new Error("The practice account has no owner");
      await api.submitOwnerAction({ kind: "set-mode", mandateId: mandate, to: "Normal" }, owner.address);
      // The crash left the price flat at its low. The Agent only buys a price that rises.
      await api.setScenarioApi("practice");
    },
    async close(mandate) {
      const { returnedToOwner, bountyPaid } = await api.unwindAsStrangerApi(mandate);
      return { returned: tokenAmountToNumber(returnedToOwner), fee: tokenAmountToNumber(bountyPaid) };
    },
    follow(onNews) {
      const events = openAgentEvents();
      const read = (event: Event): unknown => JSON.parse((event as MessageEvent<string>).data);
      events.addEventListener("state", (event) => onNews({ state: parseConsoleState(read(event)) }));
      events.addEventListener("decision", (event) => onNews({ decision: parseDecisionView(read(event)) }));
      return () => events.close();
    },
  };
}
