import { expect, it } from "vitest";
import type { Account } from "./account";
import { choiceOf, offer } from "./taking";

const account = (over: Partial<Account> & { lifecycle?: string } = {}): Account =>
  ({
    worth: 20.06, free: 17.03, inMarket: 10, lent: 0, needsYou: false,
    row: { lifecycle: over.lifecycle ?? "Active", lending: { loan: null } },
    ...over,
  }) as unknown as Account;

it("leaves the trade alone for what is free, and only sells it for everything", () => {
  expect(offer(account(), 10)).toMatchObject({ amount: 10, all: false, lead: "The open $10.00 trade stays open." });
  expect(offer(account(), "all")).toMatchObject({ amount: 20.06, all: true, lead: "It sells the open $10.00 trade first." });
});

it("keeps meaning everything when the price moves", () => {
  const chosen = choiceOf(20.06, account());
  expect(offer(account({ worth: 20.31 }), chosen)).toMatchObject({ amount: 20.31, all: true });
  expect(choiceOf(20, account())).toBe(20);
});

it("never promises an amount between what is free and everything", () => {
  expect(offer(account(), 18)).toMatchObject({ amount: 17.03, all: false });
});

it("suggests everything when nothing is in use, when the agent needs you, and once it is ended", () => {
  expect(offer(account({ inMarket: 0, free: 20.06 }), null).all).toBe(true);
  expect(offer(account({ needsYou: true }), null).all).toBe(true);
  expect(offer(account({ lifecycle: "Killed" }), 5)).toMatchObject({ all: true, amount: 20.06 });
  expect(offer(account(), null)).toMatchObject({ amount: 10, all: false });
});
