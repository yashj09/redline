import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPractice, type Practice } from "../../../agent/src/practice.test-utils.js";
import type { ContractAnswer } from "../lib/contract-check";
import { accountsOf } from "./account";
import { closableIn, drillsFor, headlineFor, keyDrill, phaseOf, type DrillState } from "./drills";
import { OwnerStore } from "./owner-store";
import { rulesOf } from "./rules";
import { connect } from "./store.test-utils";

const transport = vi.hoisted(() => ({
  agentFetch: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  openAgentEvents: vi.fn(),
}));
vi.mock("@/lib/transport", () => transport);

let practice: Practice;
let store: OwnerStore;
let answers: { notional: bigint; reply: (answer: ContractAnswer) => void }[];
const REFUSED: ContractAnswer = { kind: "refused", ledger: 7, elapsedMs: 640 };

beforeEach(async () => {
  practice = await startPractice();
  connect(transport, practice);
  answers = [];
  store = new OwnerStore((notional) => new Promise((reply) => answers.push({ notional, reply })));
  await practice.pass(1);
  await store.begin();
});
afterEach(() => practice.stop());

const view = () => store.getView();
const current = () => view().accounts.current;
const phase = () => phaseOf(current(), view().state);
const lines = () => view().lines.map(({ tag, text }) => `${tag} ${text}`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function until(wanted: ReturnType<typeof phase>, seconds = 60): Promise<void> {
  for (let i = 0; i < seconds && phase() !== wanted; i += 1) await practice.pass(1);
  expect(phase()).toBe(wanted);
}
const drills = (over: Partial<DrillState> = {}) =>
  drillsFor({ phase: phase(), busy: view().busy !== null, nobody: false, live: false, owes: false, theirs: false, asking: false, traded: true, refusedOnce: false, crashedOnce: false, closableIn: 0, ...over });
const actions = () => drills().drills.map(({ action }) => action);

describe("the drills, on a real agent", () => {
  it("has an agent at work without being asked, and starts only one", async () => {
    await until("trading");
    expect(current()).toMatchObject({ inMarket: 10, limit: 20 });
    expect(view().demo).toBe(current()!.id);
    await store.begin();
    expect(practice.engine.getState().strategies).toHaveLength(1);
  });

  it("crashes, brakes itself and locks, then trades again when it is restarted", async () => {
    await until("trading");
    expect(actions()).toEqual(["break", "crash", "kill"]);
    await store.crash();
    await until("locked");
    expect(actions()).toEqual([null, "restart", "kill"]);
    expect(drills().lead).toBe(2);
    expect(headlineFor(phase(), current(), null).text).toMatch(/^It lost \$\d\.\d\d, past its \$0\.50 brake, and locked itself\.$/);
    expect(lines()).toContainEqual(expect.stringMatching(/^BRAKE lost \$\d\.\d\d, brake was \$0\.50: closing only$/));
    expect(lines()).toContain("BRAKE locked itself, only you can restart it");
    await store.again();
    await until("trading");
  });

  it("goes from a dead agent to money back, and starts over", async () => {
    await until("trading");
    await store.silence();
    expect(phase()).toBe("silent");
    expect(actions()).toEqual([null, "restart", null]);
    await until("claimable", 80);
    expect(actions()).toEqual([null, "restart", "close"]);
    await store.closeAsPasserBy();
    expect(phase()).toBe("closed");
    expect(headlineFor(phase(), current(), view().payout)).toMatchObject({ text: `$${view().payout!.amount.toFixed(2)} came back to you.`, tone: "gain" });
    expect(actions()).toEqual([null, null, "start"]);

    const closed = current()!.id;
    await store.startDemo();
    await until("trading");
    expect(current()!.id).not.toBe(closed);
    expect(view().payout).toBeNull();
  });

  it("says how the money came back even once it shows another agent", async () => {
    store.setDraft({ deposit: 15, strategy: "carry" });
    await store.startSetup();
    const own = current()!.id;
    store.choose(view().demo);
    await store.silence();
    await until("claimable", 80);
    await store.closeAsPasserBy();
    store.showOpen();
    expect(current()!.id).toBe(own);
    expect(headlineFor(phase(), current(), view().payout).text).toMatch(/came back to you/);
  });
});

describe("the news of a payout", () => {
  const elsewhere = async (then: () => Promise<unknown>) => {
    await store.startSetup();
    const own = current()!.id;
    store.choose(view().demo);
    await store.silence();
    await until("claimable", 80);
    await store.closeAsPasserBy();
    store.choose(own);
    await until("trading");
    expect(headline().text).toMatch(/came back to you/);
    await then();
    return headline().text;
  };
  const headline = () => headlineFor(phase(), current(), view().payout);

  it("gives way as soon as the agent on screen is in trouble", async () => {
    expect(await elsewhere(async () => {
      await store.crash();
      await practice.pass(1);
      expect(headline().text).toBe("The market is falling.");
      await until("locked");
    })).toMatch(/locked itself/);
  });

  it("gives way to an agent the owner stopped, one that went silent, and another that is closed", async () => {
    expect(await elsewhere(() => store.stop())).toBe("You stopped it.");
    await store.again();
    await store.silence();
    expect(headline().text).toBe("It stopped checking in.");
    const { payout } = view();
    const closed = accountsOf({ ...view().state!, strategies: view().state!.strategies.map((row) => ({ ...row, lifecycle: "Unwound" as const })) }, current()!.id);
    expect(headlineFor("closed", closed.current, payout).text).toBe("This account is closed.");
  });
});

describe("the drill keys", () => {
  const { drills: ready } = drillsFor({
    phase: "claimable", busy: false, nobody: false, live: false, owes: false, theirs: false, asking: false, traded: true, refusedOnce: true, crashedOnce: true, closableIn: 0,
  });
  const presses = (over: Partial<Parameters<typeof keyDrill>[2]>) => ([0, 1, 2] as const).map((place) => keyDrill(place, ready, { live: false, onScreen: true, ...over }));

  it("press the buttons that are on screen, and only those", () => {
    expect(presses({})).toEqual([null, "restart", "close"]);
    expect(presses({ onScreen: false })).toEqual([null, null, null]);
  });

  it("never touch real testnet money: in live only the question to the contract has a key", () => {
    expect(presses({ live: true })).toEqual([null, null, null]);
    const trading = drillsFor({
      phase: "trading", busy: false, nobody: true, live: true, owes: false, theirs: false, asking: false, traded: true, refusedOnce: false, crashedOnce: false, closableIn: 0,
    }).drills;
    expect(([0, 1, 2] as const).map((place) => keyDrill(place, trading, { live: true, onScreen: true }))).toEqual(["break", null, null]);
  });
});

describe("which drill applies", () => {
  const state = (over: Partial<DrillState>): DrillState => ({
    phase: "trading", busy: false, nobody: false, live: false, owes: false, theirs: false, asking: false, traded: true, refusedOnce: false, crashedOnce: false, closableIn: 0, ...over,
  });
  const whys = (over: Partial<DrillState>) => drillsFor(state(over)).drills.map(({ why }) => why);

  it("suggests the next one after each that is done", () => {
    expect(drillsFor(state({})).lead).toBe(0);
    expect(drillsFor(state({ refusedOnce: true })).lead).toBe(1);
    expect(drillsFor(state({ refusedOnce: true, crashedOnce: true })).lead).toBe(2);
  });

  it("says why a drill does not apply", () => {
    expect(whys({ phase: "waiting" })[1]).toBe("between trades");
    expect(whys({ phase: "waiting", traded: false })[1]).toBe("no trade yet");
    expect(whys({ phase: "silent", closableIn: 2.2 })[2]).toBe("in 3 s");
    expect(whys({ phase: "locked" })[0]).toBe("agent locked");
    expect(whys({ busy: true })).toEqual(["", "one moment", "one moment"]);
  });

  it("never offers a practice agent on testnet, and puts an open loan first", () => {
    const last = (over: Partial<DrillState>) => drillsFor(state({ live: true, ...over })).drills[2].action;
    expect(last({ phase: "starting", nobody: true })).toBe("setup");
    expect(last({ phase: "closed" })).toBe("setup");
    expect(last({ phase: "closed", owes: true })).toBe("loan");
  });

  it("never starts the practice agent over from an account the owner set up", () => {
    const last = drillsFor(state({ phase: "closed", theirs: true })).drills[2];
    expect(last).toMatchObject({ label: "Set up a new agent", action: "setup" });
    expect(drillsFor(state({ phase: "closed" })).drills[2]).toMatchObject({ label: "Start over", action: "start" });
  });

  it("lets a visitor ask the contract before the agent is there", () => {
    expect(phaseOf(null, null)).toBe("starting");
    expect(drillsFor(state({ phase: "starting" })).drills[0].action).toBe("break");
    expect(whys({ phase: "starting", nobody: true })).toEqual(["", "no agent", "no agent"]);
  });
});

describe("asking the contract", () => {
  it("asks once at a time, and gives no verdict without an answer", async () => {
    void store.ask(50);
    void store.ask(50);
    expect(answers.map(({ notional }) => notional)).toEqual([500_000_000n]);
    expect(view().ask).toMatchObject({ kind: "asking", amount: 50 });
    answers[0]!.reply(REFUSED);
    await settle();
    expect(view().ask).toMatchObject({ kind: "answered", answer: REFUSED });

    void store.ask(20.01);
    expect(answers[1]!.notional).toBe(200_100_000n);
    answers[1]!.reply({ kind: "unavailable", reason: "Could not reach Stellar testnet" });
    await settle();
    expect(view().ask).toMatchObject({ kind: "answered", answer: { kind: "unavailable" } });
    expect(view().asked).toHaveLength(2);
  });

  it("keeps an answer that comes after the market crashed for the log, and off the panel", async () => {
    await until("trading");
    void store.ask(50);
    await store.crash();
    void store.ask(20);
    answers[0]!.reply(REFUSED);
    await settle();
    expect(view().ask).toMatchObject({ kind: "asking", amount: 20 });
    expect(view().asked.map(({ amount }) => amount)).toEqual([50]);
  });
});

describe("the log", () => {
  it("names the practice contract, with the limit that held at the time", async () => {
    await until("trading");
    expect(lines()).toContain("CHAIN practice contract: $10.00 inside $20, allowed");
    expect(lines()).toContainEqual(expect.stringMatching(/^TRADE bought \$10\.00 at \$0\.11\d{3}, price rising$/));
    await store.save(current()!.id, { ...rulesOf(current()!), limit: 5 });
    expect(lines()).toContain("CHAIN practice contract: $10.00 inside $20, allowed");
    await store.askForTooMuch(50);
    expect(lines()).toContain("CHAIN practice contract REFUSED $50.00: #7 OrderTooLarge");
    expect(lines().some((line) => /^CHAIN (testnet )?contract/.test(line))).toBe(false);
  });

  it("stays readable: check-ins fold into one line, and each thing is there once", async () => {
    await until("trading");
    await practice.pass(300);
    const all = view().lines;
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    expect(all.filter(({ tag }) => tag === "BEAT").some(({ times }) => (times ?? 1) > 2)).toBe(true);
    expect(all.length).toBeLessThan(30);
    expect(all.map(({ at }) => at)).toEqual([...all.map(({ at }) => at)].sort((a, b) => a - b));
  });

  it("is the same story after a reload", async () => {
    await until("trading");
    await practice.pass(60);
    const told = lines().filter((line) => /^(TRADE|YOU)/.test(line));
    store = new OwnerStore();
    for (let i = 0; i < 10 && view().lines.length === 0; i += 1) await practice.pass(1);
    expect(lines().filter((line) => /^(TRADE|YOU)/.test(line)).slice(0, told.length)).toEqual(told);
    expect(view().prices.length).toBeGreaterThan(1);
  });
});

it("counts down the silence from the last check-in the page saw", async () => {
  await until("trading");
  await store.silence();
  const now = performance.now();
  const left = closableIn(current(), 10, now);
  expect(left).toBeGreaterThan(3);
  expect(left).toBeLessThanOrEqual(6);
  expect(closableIn(current(), 10, now + 2_000)).toBeCloseTo(left - 2, 5);
  expect(closableIn(null, 10, now)).toBe(0);
});
