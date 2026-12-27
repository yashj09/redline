import { describe, expect, it } from "vitest";
import { MoneyStillInside, plainError } from "./errors";

const LIVE = { live: true, wallet: 50 };
const UNKNOWN = new Error(`Transaction outcome unknown: Stellar did not say what became of ${"a".repeat(64)}`);

describe("when nobody knows whether money moved", () => {
  it.each([
    ["the network never said", UNKNOWN, {}],
    ["the reply was lost on the way back", new TypeError("Failed to fetch"), { sent: true }],
    ["the proxy gave up", new Error("Request failed with HTTP 504"), { sent: true }],
  ])("%s: it says so, and asks for a look at the balance before another try", (_, error, over) => {
    const text = plainError(error, { ...LIVE, ...over });
    expect(text).toMatch(/may (still )?have gone through/);
    expect(text).toMatch(/balance.*before/i);
    expect(text).not.toMatch(/then try again|try again in/i);
  });

  it("keeps that warning when it was the last step of closing an account", () => {
    const text = plainError(new MoneyStillInside(UNKNOWN), LIVE);
    expect(text).toMatch(/stopped for good.*may (still )?have gone through/);
    expect(text).not.toMatch(/still in the account/);
  });
});

it("says a transaction whose time ran out moved nothing, so another try is safe", () => {
  expect(plainError(new Error("Transaction NOT_FOUND: its time ran out before a ledger took it"), LIVE)).toMatch(/nothing (was )?moved.*try again/i);
});

it("tells someone who only opened the page to check the connection", () => {
  expect(plainError(new TypeError("Failed to fetch"), { live: false, wallet: null })).toBe("No answer. Check your connection, then try again.");
});
