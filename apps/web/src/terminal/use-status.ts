import { useOwner } from "@/app/context";
import { closableIn, drillsFor, phaseOf, type Drills, type Phase, type Place } from "@/app/drills";
import { nameOf, waitsForOwner } from "@/app/account-words";
import type { Status } from "@/app/status";
import { useNow } from "./use-store";

/** What is going on with the agent on screen, and which of the safety tests can run. */
export function useStatus(): { readonly status: Status; readonly drills: Drills; readonly next: Place | null; readonly phase: Phase } {
  const { view, read, live } = useOwner();
  const { state, offline, accounts: { current, all }, busy, ask, log, passed, latest, demo, payout, options } = view;
  const phase = phaseOf(current, state);
  useNow(200, phase === "silent");
  const clockSpeed = state?.clockSpeed ?? 1;
  const traded = log.acts.some(({ fill }) => fill !== undefined);
  const { drills, next } = drillsFor({
    phase, busy: busy !== null, nobody: offline !== null || live, asking: ask.kind === "asking", traded, passed,
  });
  const status = read({
    account: current, phase, drills, next, live, offline, ask, payout, traded, clockSpeed,
    theirs: current !== null && current.id !== demo,
    name: current ? nameOf(current, options) : "the agent",
    // Before its first look at the market, an agent has no price and no trouble either.
    priced: latest === null || state?.feed != null,
    elsewhere: all.some((account) => account.id !== current?.id && waitsForOwner(account)),
    closableIn: closableIn(current, clockSpeed, performance.now()),
  });
  return { status, drills, next, phase };
}
