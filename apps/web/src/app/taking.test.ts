import { describe, expect, it } from "vitest";
import type { Account } from "./account";
import { asPasserBy, cashIn, choiceOf, dealOf, offer, whyOff } from "./taking";

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1e7));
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

it("names the fee before anyone closes it as a passer-by", () => {
  expect(asPasserBy(account({ fee: 0.1 }))).toEqual([
    "First it sells the open $10.00 trade at the next signed price.",
    "The $0.10 fee goes to the passer-by, a new testnet account this page makes for it. You don\u2019t get that back.",
    "About $19.96 goes to your wallet.",
    "The account closes for good. To trade again, you set up a new agent.",
  ]);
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

describe("with a loan of $55 against 800 XLM worth $96", () => {
  const LOAN = { debt: usdc(55), collateralAmount: 8_000_000_000n, collateralDeltaUsdc: usdc(96) };
  /** The account's own dollars. Its worth also counts the XLM, less the debt. */
  const withLoan = (cash: number, over: Partial<Account> = {}): Account =>
    account({
      worth: cash + 41, free: cash, fee: 0.1, inMarket: 0,
      row: { lifecycle: "Active", equity: usdc(cash + 41), lending: { loan: LOAN } } as never,
      ...over,
    });

  it("counts only dollars as dollars, and says the XLM comes back when the cash repays the loan", () => {
    const taking = offer(withLoan(100), "all");
    expect(cashIn(withLoan(100))).toBe(100);
    expect(taking).toMatchObject({ amount: 45, all: true, loan: "repaid" });
    expect(taking.body).toBe("The $55.00 loan is repaid first, and the 800 XLM behind it comes back to you too.");
    expect(taking.body).not.toMatch(/exactly/);
  });

  it("promises next to nothing when the cash cannot repay it, and says what stays behind", () => {
    const taking = offer(withLoan(30), "all");
    // The contract pays the owner the closing fee it held back, and puts the rest towards the loan.
    expect(taking).toMatchObject({ amount: 0.1, loan: "open" });
    expect(taking.body).toMatch(/about \$25\.10 of it stays open. The 800 XLM behind it stays locked until you repay that/);
    expect(taking.confirm.join(" ")).toMatch(/still owe about \$25\.10/);
  });

  it("lets the free cash go without closing anything", () => {
    expect(offer(withLoan(100), null)).toMatchObject({ amount: 10, all: false });
    expect(offer(withLoan(100), choiceOf(100, withLoan(100)))).toMatchObject({ amount: 100, all: false });
  });
});

describe("what the owner agreed to", () => {
  const flat = account({ inMarket: 0, free: 20 });

  it("stands while it can still be done as agreed", () => {
    const part = dealOf(account(), 10);
    expect(part).toMatchObject({ choice: 10, sells: false });
    expect(whyOff(part, account({ worth: 19.2, needsYou: true, inMarket: 0, free: 19.2 }))).toBeNull();
    const all = dealOf(account(), "all");
    expect(all).toMatchObject({ choice: "all", sells: true });
    expect(whyOff(all, account({ worth: 19.4 }))).toBeNull();
    expect(whyOff(all, account({ inMarket: 0, free: 20 }))).toBeNull();
  });

  it("is off when a part could only be had by closing the account", () => {
    const part = dealOf(account(), 10);
    expect(whyOff(part, account({ lifecycle: "Killed" }))).toMatch(/closing.*a part/);
    expect(whyOff(part, account({ free: 7 }))).toBe("Only $7.00 can leave now, because a trade is open.");
    expect(whyOff(part, account({ status: "closed" }))).toMatch(/closed/);
  });

  it("is off when closing would now sell a trade nobody mentioned", () => {
    expect(whyOff(dealOf(flat, null), account())).toBe("It opened a $10.00 trade, so taking everything would sell that first.");
  });

  it("is off when closing would now treat the loan another way", () => {
    const LOAN = { debt: usdc(55), collateralAmount: 8_000_000_000n, collateralDeltaUsdc: usdc(96) };
    const withLoan = (cash: number) =>
      account({ worth: cash + 41, free: cash, fee: 0.1, inMarket: 0, row: { lifecycle: "Active", equity: usdc(cash + 41), lending: { loan: LOAN } } as never });
    const agreed = dealOf(withLoan(100), "all");
    expect(whyOff(agreed, withLoan(99))).toBeNull();
    expect(whyOff(agreed, withLoan(30))).toMatch(/loan/);
    expect(whyOff(dealOf(account({ inMarket: 0 }), "all"), withLoan(100))).toMatch(/loan/);
  });

  it("belongs to one agent", () => {
    expect(whyOff(dealOf(account({ id: "A" as never }), 5), account({ id: "B" as never }))).toMatch(/another agent/);
  });
});
