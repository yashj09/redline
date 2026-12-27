import { expect, it } from "vitest";
import type { Ask } from "../app/ask";
import type { ContractAnswer } from "../lib/contract-check";
import { tourSteps, withAnswer } from "./steps";

const answered = (answer: ContractAnswer, amount = 50): Extract<Ask, { kind: "answered" }> => ({ kind: "answered", id: 1, amount, answer });
const told = (answer: ContractAnswer, amount?: number) => {
  const steps = tourSteps({ limit: 20, live: false });
  withAnswer(steps, answered(answer, amount));
  return steps[1]!.popover!;
};

it("says no only when the contract did", () => {
  expect(told({ kind: "refused", ledger: 7, elapsedMs: 400 }).title).toBe("The contract said no.");
  expect(told({ kind: "within-limits", ledger: 7, elapsedMs: 400 }, 20).title).toBe("The contract said yes.");
  const silent = told({ kind: "unavailable", reason: "Could not reach Stellar testnet" });
  expect(silent.title).toBe("No answer this time.");
  expect(silent.description).toContain("Could not reach Stellar testnet.");
});

it("names the owner's own limit, and the one of the contract it asks when that is another", () => {
  const first = (limit: number) => tourSteps({ limit, live: false })[0]!.popover!.description;
  expect(first(20)).not.toContain("with a");
  expect(first(35)).toMatch(/It may have \$35 .* with a \$20 limit for \$50/);
});
