import { onStage, type StageState } from "./machine";

/** Real seconds become Agent seconds, which is what the contract's window is about. */
export function secondsSilent(state: StageState, now: number): number {
  return state.checkIn ? Math.max(0, ((now - state.checkIn.at) / 1000) * state.clockSpeed) : 0;
}

export function secondsUntilClosable(state: StageState, now: number): number {
  if (!state.checkIn) return 0;
  return Math.max(0, ((state.checkIn.at + state.checkIn.windowMs - now) / 1000) * state.clockSpeed);
}

/** How much of the fuse is left, from 1 down to 0. */
export function fuseLeft(state: StageState, now: number): number {
  const { phase } = onStage(state);
  if (phase === "claimable" || phase === "closed") return 0;
  if (!state.checkIn) return 1;
  return Math.max(0, 1 - (now - state.checkIn.at) / state.checkIn.windowMs);
}
