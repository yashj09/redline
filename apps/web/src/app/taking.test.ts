import { describe, expect, it } from "vitest";
import type { Account } from "./account";
import { cashIn, choiceOf, offer } from "./taking";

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
