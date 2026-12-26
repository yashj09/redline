import {
  parseConsoleState,
  parseDecisionView,
  tokenAmountToNumber,
  type ConsoleState,
  type ContractId,
  type DecisionView,
} from "@/lib/wire";
import type { Payout } from "@/stage/machine";

/** The engine sends a trade's money and its position as two states a moment apart. Only the second is right. */
const SETTLE_MS = 40;

export interface EngineNews {
  readonly state: ConsoleState | null;
  readonly decisions: readonly DecisionView[];
}

/** Everything the stage needs from the practice Agent. */
export interface AgentLink {
  start(): Promise<{ readonly mandate: ContractId; readonly state: ConsoleState }>;
  crash(): Promise<void>;
  kill(): Promise<void>;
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
    kill: api.killDemoAgentApi,
    async restart(mandate) {
      const { owner } = await api.fetchConsoleState();
      if (!owner) throw new Error("The practice account has no owner");
      await api.submitOwnerAction({ kind: "set-mode", mandateId: mandate, to: "Normal" }, owner.address);
      // The crash left the price flat at its low. The Agent only buys a price that rises.
      await api.setScenarioApi("lift");
    },
    async close(mandate) {
      const { returnedToOwner, bountyPaid } = await api.unwindAsStrangerApi(mandate);
      return { returned: tokenAmountToNumber(returnedToOwner), fee: tokenAmountToNumber(bountyPaid) };
    },
    follow(onNews) {
      const events = openAgentEvents();
      let state: ConsoleState | null = null;
      let decisions: DecisionView[] = [];
      let timer: ReturnType<typeof setTimeout> | null = null;

      const flush = () => {
        timer = null;
        const news = { state, decisions };
        state = null;
        decisions = [];
        onNews(news);
      };
      const later = () => {
        timer ??= setTimeout(flush, SETTLE_MS);
      };
      events.addEventListener("state", (event) => {
        state = parseConsoleState(JSON.parse((event as MessageEvent<string>).data));
        later();
      });
      events.addEventListener("decision", (event) => {
        decisions.push(parseDecisionView(JSON.parse((event as MessageEvent<string>).data)));
        later();
      });
      return () => {
        if (timer) clearTimeout(timer);
        events.close();
      };
    },
  };
}
