import { expect, it } from "vitest";
import { NO_ASK, type Ask } from "../../app/ask";
import { brakeMeterOf, CELLS, countdownOf, meterOf, WALL, type Cell } from "./meter";

const tally = (cells: readonly Cell[]) => {
  expect(cells).toHaveLength(CELLS);
  return Object.fromEntries([...new Set(cells)].map((cell) => [cell, cells.filter((other) => other === cell).length]));
};
const count = (limit: number, held: number, ask: Ask = NO_ASK) => tally(meterOf(limit, held, ask).cells);
const answered = (amount: number, kind: "refused" | "within-limits" | "unavailable"): Ask =>
  ({ kind: "answered", id: 1, amount, answer: { kind, ledger: 1, elapsedMs: 1, reason: "" } }) as Ask;

it("shows the money against the limit, at any limit", () => {
  expect(count(20, 10)).toEqual({ held: 10, room: 10, beyond: 30 });
  expect(count(1_000, 10)).toEqual({ held: 1, room: 19, beyond: 30 });
  expect(count(20, 0)).toEqual({ room: 20, beyond: 30 });
});

it("leaves the money where it was after a refusal, and hatches only what was kept out", () => {
  expect(count(20, 10, answered(50, "refused"))).toEqual({ held: 10, room: 10, refused: 30 });
  expect(count(20, 10, answered(20.01, "refused"))).toEqual({ held: 10, room: 10, refused: 1, beyond: 29 });
});

it("shows no verdict while it waits, and none without an answer", () => {
  expect(count(20, 10, { kind: "asking", id: 1, amount: 50, since: 0 })).toEqual({ held: 10, asked: 40 });
  expect(count(20, 10, answered(50, "unavailable"))).toEqual({ held: 10, room: 10, beyond: 30 });
  expect(count(20, 10, answered(15, "within-limits"))).toEqual({ held: 10, asked: 5, room: 5, beyond: 30 });
});

it("lets a trade stand out past a limit that was moved under it", () => {
  expect(count(5, 10)).toEqual({ held: WALL, over: 20, beyond: 10 });
  expect(count(9.99, 10).over).toBe(1);
});

it("keeps the brake in one place until a loss runs past the scale", () => {
  const at = (lost: number) => brakeMeterOf(0.5, lost);
  expect([at(0).wall, at(0.3).wall, at(0.6).wall]).toEqual([39, 39, 39]);
  expect(tally(at(0.3).cells)).toEqual({ lost: 23, room: 16, beyond: 11 });
  expect(tally(at(0.501).cells).overshot).toBe(1);
  expect(at(0.9).wall).toBe(28);
  expect(at(0.9).marks.at(-1)).toEqual({ at: 1, dollars: 0.9 });
});

it("runs the time out", () => {
  expect(tally(countdownOf(6, 6))).toEqual({ left: 50 });
  expect(tally(countdownOf(0.01, 6))).toEqual({ left: 1, beyond: 49 });
  expect(tally(countdownOf(0, 6))).toEqual({ beyond: 50 });
});
