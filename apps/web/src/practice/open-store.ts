import { openAgentLink } from "./agent-link";
import { PracticeStore } from "./store";

const loadContractCheck = () => import("@/lib/contract-check");

/** One store for the page's lifetime, so the run survives a visit to Details. */
export function openPracticeStore(): PracticeStore {
  const store = new PracticeStore({
    openLink: openAgentLink,
    askContract: async (notional) => {
      try {
        return await (await loadContractCheck()).askContract(notional);
      } catch {
        return { kind: "unavailable", reason: "This page could not load the contract check" };
      }
    },
    now: () => performance.now(),
  });
  // After the first paint: the engine is large, and the headline must not wait for it.
  requestAnimationFrame(() => {
    setTimeout(() => {
      void store.start();
      void loadContractCheck().catch(() => undefined);
    });
  });
  return store;
}
