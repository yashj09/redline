import { expect, it } from "vitest";
import { NO_ASK, type Ask } from "../../app/ask";
import { CELLS, meterOf, WALL } from "./meter";

const count = (limit: number, held: number, ask: Ask = NO_ASK) => {
  const { cells } = meterOf(limit, held, ask);
  expect(cells).toHaveLength(CELLS);
  return Object.fromEntries([...new Set(cells)].map((cell) => [cell, cells.filter((other) => other === cell).length]));
};
const answered = (amount: number, kind: "refused" | "within-limits" | "unavailable"): Ask =>
  ({ kind: "answered", id: 1, amount, answer: { kind, ledger: 1, elapsedMs: 1, reason: "" } }) as Ask;

it("shows the money against the wall, at any limit", () => {
  expect(count(20, 10)).toEqual({ held: 10, room: 10, beyond: 30 });
  expect(count(1_000, 10)).toEqual({ held: 1, room: 19, beyond: 30 });
  expect(count(20, 0)).toEqual({ room: 20, beyond: 30 });
});

it("runs a refused ask into the wall, and hatches only what was kept out", () => {
  expect(count(20, 10, answered(50, "refused"))).toEqual({ held: 10, stopped: 10, refused: 30 });
  expect(count(20, 10, answered(20.01, "refused"))).toEqual({ held: 10, stopped: 10, refused: 1, beyond: 29 });
});

it("shows no verdict while it waits, and none without an answer", () => {
  expect(count(20, 10, { kind: "asking", id: 1, amount: 50, since: 0 })).toEqual({ held: 10, asked: 10, beyond: 30 });
  expect(count(20, 10, answered(50, "unavailable"))).toEqual({ held: 10, room: 10, beyond: 30 });
  expect(count(20, 10, answered(15, "within-limits"))).toEqual({ held: 10, asked: 5, room: 5, beyond: 30 });
});

it("lets a trade stand out past a limit that was moved under it", () => {
  expect(count(5, 10)).toEqual({ held: WALL, over: 20, beyond: 10 });
  expect(count(9.99, 10).over).toBe(1);
});
