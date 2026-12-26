import { secondsUntilClosable } from "./check-in";
import { canCommand, onStage, type Command, type StageState } from "./machine";

export type MoveAction = Command | "break" | "start";

export interface Move {
  readonly label: string;
  /** Null when the move does not apply right now. `why` then says so. */
  readonly action: MoveAction | null;
  readonly why: string;
}

export type Moves = readonly [Move, Move, Move];

const can = (label: string, action: MoveAction): Move => ({ label, action, why: "" });
const cannot = (label: string, why: string): Move => ({ label, action: null, why });

/** Which moves apply right now, and which one the page suggests next. */
export function movesFor(state: StageState, now: number): { readonly moves: Moves; readonly lead: 0 | 1 | 2 | null } {
  const { phase } = onStage(state);
  const breakIt = (why: string | null) =>
    why === null ? can("Break the limit", "break") : cannot("Break the limit", why);
  const crashIt = (why: string | null) =>
    why === null ? can("Crash the market", "crash") : cannot("Crash the market", why);
  const killIt = (why: string | null) =>
    why === null ? can("Kill the agent", "kill") : cannot("Kill the agent", why);

  switch (phase) {
    case "waiting":
    case "trading": {
      const lead = state.crashedOnce ? 2 : state.refusedOnce ? 1 : 0;
      return {
        moves: [
          breakIt(state.pending ? "One moment" : state.ask.kind === "asking" ? "Asking now" : null),
          crashIt(phase === "waiting" ? (state.traded ? "Between trades" : "No trade yet") : canCommand(state, "crash") ? null : "One moment"),
          killIt(canCommand(state, "kill") ? null : state.mandate ? "One moment" : "Not started"),
        ],
        lead: phase === "waiting" && lead === 1 ? null : lead,
      };
    }
    case "falling":
    case "closing-only":
      return { moves: [breakIt("Crash running"), crashIt("Crash running"), killIt("Crash running")], lead: null };
    case "locked":
      return {
        moves: state.pending
          ? [breakIt("Agent locked"), cannot("Restart it yourself", "One moment"), killIt("One moment")]
          : [breakIt("Agent locked"), can("Restart it yourself", "restart"), killIt(null)],
        lead: 2,
      };
    case "silent": {
      const wait = Math.ceil(secondsUntilClosable(state, now));
      return {
        moves: [
          breakIt("Agent is dead"),
          crashIt("Agent is dead"),
          cannot("Waiting it out", wait > 0 ? `${wait} s to go` : "Any second"),
        ],
        lead: null,
      };
    }
    case "claimable":
      return {
        moves: [
          breakIt("Agent is dead"),
          crashIt("Agent is dead"),
          canCommand(state, "close") ? can("Close it as a passer-by", "close") : cannot("Close it as a passer-by", "Closing now"),
        ],
        lead: 2,
      };
    case "closed":
      return {
        moves: [breakIt("Account closed"), crashIt("Account closed"), can("Run it again", "start")],
        lead: 2,
      };
  }
}
