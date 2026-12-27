import { expect, it } from "vitest";
import type { Ask } from "../app/ask";
import type { ContractAnswer } from "../lib/contract-check";
import { tourSteps, withAnswer } from "./steps";

const answered = (answer: ContractAnswer, amount = 50): Extract<Ask, { kind: "answered" }> => ({ kind: "answered", id: 1, amount, answer });
const told = (answer: ContractAnswer, amount?: number) => {
  const steps = tourSteps();
  withAnswer(steps, answered(answer, amount));
  return steps[1]!.popover!;
};

it("says no only when the contract did", () => {
  expect(told({ kind: "refused", ledger: 7, elapsedMs: 400 }).title).toBe("A real contract said no.");
  expect(told({ kind: "within-limits", ledger: 7, elapsedMs: 400 }, 20).title).toBe("A real contract said yes.");
  const silent = told({ kind: "unavailable", reason: "Could not reach Stellar testnet" });
  expect(silent.title).toBe("No answer this time.");
  expect(silent.description).toContain("Could not reach Stellar testnet.");
});
