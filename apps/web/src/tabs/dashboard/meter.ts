import type { Ask } from "@/app/ask";

export const CELLS = 50;
/** The wall stands after this many of them, whatever the limit is. */
export const WALL = 20;
/** The scale goes this many times past the limit. */
const REACH = CELLS / WALL;

export type Cell =
  /** Money in the market. */
  | "held"
  | "room"
  | "beyond"
  /** Asked for, inside the limit, and not refused. */
  | "asked"
  /** The ask ran up to the wall. */
  | "stopped"
  /** What the contract kept out. */
  | "refused"
  /** The owner moved the limit under an open trade. */
  | "over";

export interface Meter {
  readonly cells: readonly Cell[];
  readonly marks: readonly { readonly at: number; readonly dollars: number }[];
}

const cellsFor = (dollars: number, limit: number): number =>
  dollars <= 0 ? 0 : Math.min(CELLS, Math.max(1, Math.round((dollars / limit) * WALL)));

/** Dollars as blocks against the wall. An amount one cent over still shows on the far side. */
export function meterOf(limit: number, held: number, ask: Ask): Meter {
  const filled = held > limit ? Math.max(WALL + 1, cellsFor(held, limit)) : Math.min(WALL, cellsFor(held, limit));
  const refused = ask.kind === "answered" && ask.answer.kind === "refused";
  const open = ask.kind === "asking" || (ask.kind === "answered" && ask.answer.kind === "within-limits");
  const amount = ask.kind === "none" ? 0 : ask.amount;
  const wanted = amount > limit ? Math.max(WALL + 1, cellsFor(amount, limit)) : cellsFor(amount, limit);
  const cells = Array.from({ length: CELLS }, (_, i): Cell => {
    if (i < filled) return i < WALL ? "held" : "over";
    if (refused && i < wanted) return i < WALL ? "stopped" : "refused";
    if (i >= WALL) return "beyond";
    return open && i < wanted ? "asked" : "room";
  });
  return {
    cells,
    marks: [0, 0.5, 1, 1.5, 2, REACH].map((times) => ({ at: times / REACH, dollars: times * limit })),
  };
}
