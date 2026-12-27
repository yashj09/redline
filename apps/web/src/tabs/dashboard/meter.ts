import type { Ask } from "@/app/ask";

export const CELLS = 50;
/** The limit stands after this many of them, whatever it is. */
export const WALL = 20;
/** The scale goes this many times past the limit. */
const REACH = CELLS / WALL;
/** Room past the brake, for a loss that overshoots it. A bigger one moves the brake to the left. */
const PAST_BRAKE = 1.28;

export type Cell =
  /** Money in the market. */
  | "held"
  | "room"
  | "beyond"
  /** Asked for, and not answered or allowed. */
  | "asked"
  /** What the contract kept out. */
  | "refused"
  /** The owner moved the limit under an open trade. */
  | "over"
  /** Lost so far, up to the brake. */
  | "lost"
  /** Lost past the brake. */
  | "overshot"
  /** Time left. */
  | "left";

export interface Mark {
  /** Share of the width. */
  readonly at: number;
  readonly dollars: number;
}

export interface Meter {
  readonly cells: readonly Cell[];
  /** After how many cells the mark stands. */
  readonly wall: number;
  readonly marks: readonly Mark[];
}

const cellsFor = (amount: number, of: number, cells: number): number =>
  amount <= 0 ? 0 : Math.min(CELLS, Math.max(1, Math.round((amount / of) * cells)));

const fill = (cell: (i: number) => Cell): readonly Cell[] => Array.from({ length: CELLS }, (_, i) => cell(i));

/** Dollars against the limit. An amount one cent over still shows on the far side. */
export function meterOf(limit: number, held: number, ask: Ask): Meter {
  const past = (amount: number) => (amount > limit ? Math.max(WALL + 1, cellsFor(amount, limit, WALL)) : Math.min(WALL, cellsFor(amount, limit, WALL)));
  const filled = past(held);
  const refused = ask.kind === "answered" && ask.answer.kind === "refused";
  const open = ask.kind === "asking" || (ask.kind === "answered" && ask.answer.kind === "within-limits");
  const wanted = ask.kind === "none" ? 0 : past(ask.amount);
  return {
    wall: WALL,
    cells: fill((i) => {
      if (i < filled) return i < WALL ? "held" : "over";
      if (refused && i >= WALL && i < wanted) return "refused";
      if (open && i < wanted) return "asked";
      return i < WALL ? "room" : "beyond";
    }),
    marks: [0, 0.5, 1, 1.5, 2, REACH].map((times) => ({ at: times / REACH, dollars: times * limit })),
  };
}

/** A loss against the agent's own brake, which it can go past. */
export function brakeMeterOf(brake: number, lost: number): Meter {
  const most = Math.max(brake * PAST_BRAKE, lost);
  const wall = Math.min(CELLS - 1, Math.round((brake / most) * CELLS));
  const filled = lost > brake ? Math.max(wall + 1, cellsFor(lost, most, CELLS)) : Math.min(wall, cellsFor(lost, most, CELLS));
  return {
    wall,
    cells: fill((i) => (i < filled ? (i < wall ? "lost" : "overshot") : i < wall ? "room" : "beyond")),
    marks: [{ at: 0, dollars: 0 }, { at: wall / CELLS / 2, dollars: brake / 2 }, { at: wall / CELLS, dollars: brake }, ...(lost === most ? [{ at: 1, dollars: most }] : [])],
  };
}

/** Time that runs out. */
export const countdownOf = (left: number, of: number): readonly Cell[] => {
  const filled = cellsFor(left, of, CELLS);
  return fill((i) => (i < filled ? "left" : "beyond"));
};
