import { useOwner } from "@/app/context";
import { closableIn, drillsFor, phaseOf, type Drills, type Phase } from "@/app/drills";
import { useNow } from "./use-store";

/** Which drills apply to the agent on screen, right now. */
export function useDrills(): { readonly drills: Drills; readonly lead: 0 | 1 | 2 | null; readonly phase: Phase } {
  const { view, live } = useOwner();
  const { state, offline, accounts: { current }, busy, ask, asked, log, crashedOnce, demo } = view;
  const phase = phaseOf(current, state);
  useNow(250, phase === "silent");
  return {
    phase,
    ...drillsFor({
      phase,
      busy: busy !== null,
      nobody: offline !== null || live,
      live,
      owes: current?.status === "closed" && current.row.lending.loan !== null,
      theirs: current !== null && current.id !== demo,
      asking: ask.kind === "asking",
      traded: log.acts.some(({ fill }) => fill !== undefined),
      refusedOnce: asked.some(({ answer }) => answer.kind === "refused"),
      crashedOnce,
      closableIn: closableIn(current, state?.clockSpeed ?? 1, performance.now()),
    }),
  };
}
