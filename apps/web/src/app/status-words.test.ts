import { describe, expect, it } from "vitest";
import type { ContractAnswer } from "../lib/contract-check";
import type { StrategyRow } from "../lib/wire";
import type { Account } from "./account";
import type { Ask } from "./ask";
import { closingReceipt } from "./closing";
import { drillsFor, NONE_PASSED, type Passed, type Phase } from "./drills";
import type { Payout } from "./owner-view";
import { actFor, type Situation } from "./status";
import { statusFor } from "./status-words";

const ID = "CA" as Account["id"];
const LOAN = { collateralAmount: 8_000_000_000n, debt: 550_000_000n, collateralDeltaUsdc: 930_000_000n };
const account = (over: Partial<Account> = {}, row: Partial<Record<keyof StrategyRow, unknown>> = {}): Account => ({
  id: ID, status: "trading", needsYou: false, worth: 20, result: 0, since: "opened", limit: 20, inMarket: 10, lost: 0, brake: 0.5, brakeSetAt: 0.5, fee: 0.1,
  free: 10, lent: 0, silenceAllowed: 60, row: { strategyKind: "trend", lending: { loan: null }, agentError: null, equity: 200_000_000n, ...row } as unknown as StrategyRow, ...over,
}) as Account;

const ALL: Passed = { limit: true, brake: true, silence: true };
interface Case extends Partial<Omit<Situation, "drills" | "next">> { readonly passed?: Passed; readonly busy?: boolean }
const situation = ({ passed = NONE_PASSED, busy = false, ...over }: Case = {}): Situation => {
  const { phase = "trading" as Phase, live = false, ask = { kind: "none" } as Ask, traded = true } = over;
  return {
    account: account(), live, offline: null, payout: null, theirs: false, name: "Trend Follower", priced: true, elsewhere: false, closableIn: 0, clockSpeed: 10,
    ...drillsFor({ phase, busy, nobody: live, asking: ask.kind === "asking", traded, passed }), ...over, phase, ask, traded,
  };
};
const status = (over?: Case) => statusFor(situation(over));
const answered = (answer: ContractAnswer, amount = 50): Ask => ({ kind: "answered", id: 1, amount, answer });
const REFUSED = answered({ kind: "refused", ledger: 7, elapsedMs: 400 });
const payout = (over: Partial<Payout> = {}): Payout => ({ id: ID, amount: 19.26, by: "passer-by", fee: 0.1, sold: false, left: 0, closed: true, loan: null, tx: {} as never, ...over });

describe("what the status panel says and offers", () => {
  const LOCKED = { phase: "locked", account: account({ status: "locked", inMarket: 0, lost: 0.64, worth: 19.36 }) } as const;
  const SILENT = { phase: "silent", account: account({ status: "quiet", needsYou: true }), closableIn: 3.2 } as const;
  const CLAIMABLE = { phase: "claimable", account: account({ status: "quiet", needsYou: true, inMarket: 0, worth: 19.36 }) } as const;
  const CLOSED = { phase: "closed", account: account({ status: "closed", worth: 0, inMarket: 0 }) } as const;
  const need = (kind: Account["status"], over: Partial<Account> = {}) => ({ phase: "waiting" as const, account: account({ status: kind, needsYou: true, ...over }) });

  it.each<[string, Case, string, string | null]>([
    ["starting", { account: null, phase: "starting" }, "Starting the agent", "break"],
    ["the agent does not answer", { account: null, phase: "starting", offline: "No answer." }, "The agent isn\u2019t answering", "retry"],
    ["nobody set one up on testnet", { account: null, phase: "starting", live: true }, "No agent yet", "setup"],
    ["trading", {}, "Trading within limit", "break"],
    ["trading, limit seen", { passed: { ...NONE_PASSED, limit: true } }, "Trading within limit", "crash"],
    ["trading, limit and brake seen", { passed: { ...ALL, silence: false } }, "Trading within limit", "kill"],
    ["trading, all seen", { passed: ALL }, "Trading within limit", "setup"],
    ["trading, all seen, an agent of their own", { passed: ALL, theirs: true }, "Trading within limit", "journal"],
    ["between trades", { phase: "waiting", account: account({ inMarket: 0 }), passed: { ...NONE_PASSED, limit: true } }, "Between trades", null],
    ["too little money", { phase: "waiting", account: account({ inMarket: 0, worth: 2 }) }, "Too little to trade with", "add"],
    ["a strategy practice cannot run", { phase: "waiting", account: account({ inMarket: 0 }, { strategyKind: "carry" }) }, "It can\u2019t trade in practice", "setup"],
    ["asking", { ask: { kind: "asking", id: 1, amount: 50, since: 0 } }, "Asking the contract", null],
    ["refused", { ask: REFUSED, passed: { ...NONE_PASSED, limit: true } }, "Contract refused $50", "crash"],
    ["allowed", { ask: answered({ kind: "within-limits", ledger: 7, elapsedMs: 400 }, 20) }, "Contract allows $20", "break"],
    ["no answer", { ask: answered({ kind: "unavailable", reason: "Could not reach Stellar testnet" }, 20.01) }, "No answer from Stellar", "ask-again"],
    ["falling", { phase: "falling" }, "The market is falling", null],
    ["closing only", { phase: "closing-only", account: account({ status: "closing-only" }) }, "Brake hit, selling now", null],
    ["locked", LOCKED, "Agent locked", "restart"],
    ["stopped by its owner", { phase: "locked", account: account({ status: "stopped" }) }, "You stopped the agent", "restart"],
    ["empty", { phase: "locked", account: account({ status: "stopped", worth: 0, inMarket: 0 }) }, "No money in the account", "add"],
    ["silent", SILENT, "The agent went silent", null],
    ["silent on testnet", { ...SILENT, live: true }, "The agent went silent", "restart"],
    ["anyone can close", CLAIMABLE, "Anyone can close now", "close"],
    ["closed by a passer-by", { ...CLOSED, payout: payout() }, "$19.26 came back to you", "start"],
    ["closed by its owner", { ...CLOSED, payout: payout({ by: "owner", fee: 0 }) }, "$19.26 came back to you", "start"],
    ["closed, an agent of their own", { ...CLOSED, theirs: true }, "This account is closed", "setup"],
    ["closed with a loan left", { ...CLOSED, account: account({ status: "closed" }, { lending: { loan: LOAN } }) }, "The loan is still open", "loan"],
    ["expired", need("expired"), "Its time is up", "restart"],
    ["paused", need("paused"), "The price went missing", "restart"],
    ["an error", need("error"), "The agent hit an error", "restart"],
    ["closing half done", need("ended"), "One step left to close", "withdraw"],
    ["a loan guard past its brake", { ...need("closing-only"), phase: "closing-only" }, "It can only sell now", "restart"],
  ])("%s", (_, over, title, act) => {
    const said = status(over);
    expect(said.title).toBe(title);
    expect(said.step.act).toBe(act);
    // Two or three lines on a phone. A longer one would push everything below it.
    expect(said.text.length).toBeLessThanOrEqual(150);
    expect(said.step.label).not.toBe("");
  });

  it("never lets a real trade's owner be pushed into a test that costs them", () => {
    expect(status({ live: true, passed: { ...NONE_PASSED, limit: true } }).step.act).toBe("journal");
    for (const live of [LOCKED, CLAIMABLE, {}]) {
      const said = situation({ ...live, live: true });
      expect(["c", "x"].map((letter) => actFor(letter, statusFor(said), said.drills, true))).toEqual([null, null]);
    }
  });

  it("only calls it a Stellar contract where one refuses at that amount", () => {
    expect(status().text).toContain("A Stellar contract refuses anything over $20.00.");
    expect(status({ account: account({ limit: 35 }) }).text).toContain("Its practice contract refuses anything over $35.00.");
    expect(status({ account: account({ limit: 35 }), live: true }).text).toContain("A Stellar contract refuses anything over $35.00.");
    expect(status({ account: account({ limit: 35 }), ask: REFUSED }).text).toMatch(/over the \$20\.00 limit.*its own limit, \$35\.00/);
  });

  it("says nothing needs you only when nothing does", () => {
    expect(status().text).toContain("Nothing needs you.");
    expect(status({ elsewhere: true }).text).toContain("Another of your agents needs you.");
  });

  it("puts what an owner has to decide in place of the tests", () => {
    expect(status(need("expired"))).toMatchObject({ tests: false, more: [{ act: "rules" }, { act: "withdraw" }] });
    expect(status(LOCKED).tests).toBe(true);
  });
});

describe("the news of a payout", () => {
  const elsewhere = payout({ id: "CB" as Account["id"] });
  it("stays while the page shows another agent that is well, and can be put away", () => {
    expect(status({ payout: elsewhere })).toMatchObject({ kind: "returned", step: { act: "seen", label: "See Trend Follower" } });
  });
  it.each<Phase>(["falling", "closing-only", "locked", "silent", "claimable"])("gives way to an agent that is %s", (phase) => {
    expect(status({ payout: elsewhere, phase }).kind).not.toBe("returned");
  });
});

describe("the letters", () => {
  const press = (letter: string, over?: Case) => {
    const now = situation(over);
    return actFor(letter, statusFor(now), now.drills, now.live);
  };
  it("press what is in sight", () => {
    expect(["b", "c", "x"].map((letter) => press(letter))).toEqual(["break", "crash", "kill"]);
    expect(["b", "c", "x"].map((letter) => press(letter, { phase: "locked", account: account({ status: "locked", lost: 0.6 }) }))).toEqual([null, "restart", "kill"]);
    expect(["b", "c", "x"].map((letter) => press(letter, { phase: "claimable", account: account({ status: "quiet" }) }))).toEqual([null, "restart", "close"]);
    expect(press("x", { phase: "waiting", account: account({ status: "paused", needsYou: true }) })).toBeNull();
  });
});

describe("what closing would pay", () => {
  it("takes the fee from what is there, and says about while a trade is open", () => {
    expect(closingReceipt(account({ worth: 19.36, inMarket: 0 }))).toMatchObject({
      lines: [["Account before closing", "$19.36"], ["Passer-by\u2019s fee", "\u2212$0.10"]], total: { amount: "$19.26" },
    });
    expect(closingReceipt(account()).total?.amount).toBe("about $19.90");
  });
  it("settles a loan first", () => {
    // $80 of cash, a $55 loan, and $93 of XLM behind it.
    const owing = account({ worth: 118, inMarket: 0 }, { equity: 1_180_000_000n, lending: { loan: LOAN } });
    expect(closingReceipt(owing)).toMatchObject({ lines: [["Account before closing", "$80.00"], ["Goes to the loan first", "\u2212$55.00"], ["Passer-by\u2019s fee", "\u2212$0.10"]], total: { amount: "$24.90" } });
  });
});
