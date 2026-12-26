import { describe, expect, it } from "vitest";
import { askFromHeight, heightOverLine, isSlab, lossScale, type Box } from "./geometry";

const box: Box = { gutter: 48, width: 1344, field: 400, zone: 240, slab: false };

describe("the stage's measure", () => {
  it("puts the limit exactly at the line, and $50 at the top of the zone", () => {
    expect(askFromHeight(0, box)).toBe(0);
    expect(askFromHeight(200, box)).toBe(10);
    expect(askFromHeight(400, box)).toBe(20);
    expect(askFromHeight(640, box)).toBeCloseTo(50);
    expect(askFromHeight(401, box)).toBeGreaterThan(20);
  });

  it("draws an ask where the pointer that asked for it is", () => {
    for (const height of [410, 480, 560, 620]) {
      expect(heightOverLine(askFromHeight(height, box), box)).toBeCloseTo(height - 400);
    }
    expect(heightOverLine(20, box)).toBe(0);
    expect(heightOverLine(99.99, box)).toBeLessThan(box.zone);
  });

  it("keeps the brake at one depth until a loss would reach the floor", () => {
    const brakeAt = (loss: number) => lossScale(0.5, loss, box) * 0.5;
    expect(brakeAt(0.94)).toBe(brakeAt(0.56));
    expect(lossScale(0.5, 3, box) * 3).toBeLessThan(box.field);
  });

  it("switches to a solid block on phones only", () => {
    expect(isSlab(1344, 395)).toBe(false);
    expect(isSlab(960, 334)).toBe(false);
    expect(isSlab(354, 367)).toBe(true);
    expect(isSlab(324, 238)).toBe(true);
  });
});
