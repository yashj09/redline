import { expect, it } from "vitest";
import { shortUsd, signedUsd, usd } from "./money";

it("puts separators in large amounts and leaves small ones alone", () => {
  expect([usd(1_000_000), usd(1_234.5), usd(999.99), usd(0)]).toEqual(["$1,000,000.00", "$1,234.50", "$999.99", "$0.00"]);
  expect([shortUsd(25_000), shortUsd(1_250.5), shortUsd(10)]).toEqual(["$25,000", "$1,250.50", "$10"]);
  expect(signedUsd(-1_234_567)).toBe("\u2212$1,234,567.00");
});
