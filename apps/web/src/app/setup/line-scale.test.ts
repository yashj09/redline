import { expect, it } from "vitest";
import { heightOf, limitAt } from "./line-scale";

const box = { field: 400, reach: 124 };

it("gives back the dollars a height stands for, at every step the drag can reach", () => {
  for (const limit of [1, 2, 7, 20, 21, 25, 30, 35, 60, 95, 100]) expect(limitAt(heightOf(limit, box), box)).toBe(limit);
});

it("keeps a dollar the same height as on Home up to $20, and fits any line on screen", () => {
  expect(heightOf(10, box)).toBe(200);
  expect(heightOf(5_000, box)).toBe(box.field + box.reach);
  expect(limitAt(-50, box)).toBe(1);
  expect(limitAt(9_999, box)).toBe(100);
});
