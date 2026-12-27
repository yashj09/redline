import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPractice, type Practice } from "../../../agent/src/practice.test-utils.js";
import type { ContractAnswer } from "../lib/contract-check";
import { closableIn, drillsFor, NONE_PASSED, phaseOf, type DrillState } from "./drills";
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
const tests = () => drillsFor({ phase: phase(), busy: view().busy !== null, nobody: false, asking: false, traded: true, passed: view().passed });
const runnable = () => tests().drills.map(({ why }) => why === null);

describe("the safety tests, on a real agent", () => {
  it("has an agent at work without being asked, and starts only one", async () => {
    await until("trading");
    expect(current()).toMatchObject({ inMarket: 10, limit: 20 });
    expect(view().demo).toBe(current()!.id);
    await store.begin();
    expect(practice.engine.getState().strategies).toHaveLength(1);
  });

  it("passes each one only once it has held, and then offers the next", async () => {
    await until("trading");
    expect([runnable(), tests().next]).toEqual([[true, true, true], 0]);
    void store.ask(50);
    expect(view().passed.limit).toBe(false);
    answers[0]!.reply(REFUSED);
    await settle();
    expect([view().passed, tests().next]).toEqual([{ limit: true, brake: false, silence: false }, 1]);

    await store.crash();
    expect(view().passed.brake).toBe(false);
    await until("locked");
    expect([runnable(), view().passed.brake, tests().next]).toEqual([[false, false, true], true, 2]);
    expect(lines()).toContainEqual(expect.stringMatching(/^BRAKE lost \$\d\.\d\d, brake was \$0\.50: closing only$/));
    expect(lines()).toContain("BRAKE locked itself, only you can restart it");

    await store.silence();
    await until("claimable", 80);
    expect([runnable(), view().passed.silence]).toEqual([[false, false, false], false]);
    await store.closeAsPasserBy();
    expect(phase()).toBe("closed");
    expect([view().passed.silence, tests().next]).toEqual([true, null]);

    const closed = current()!.id;
    await store.startDemo();
    await until("trading");
    expect(current()!.id).not.toBe(closed);
    expect(view().payout).toBeNull();
  });

  it("trades again when it is restarted after a crash", async () => {
    await until("trading");
    await store.crash();
    await until("locked");
    await store.again();
    await until("trading");
  });
});

it("does not call an agent silent that its owner stopped or never started", async () => {
  await until("trading");
  await store.stop();
  const stopped = current()!;
  const asleep = (sending: boolean) => ({ ...stopped, row: { ...stopped.row, agentRunning: false, heartbeat: { ...stopped.row.heartbeat, sending } } });
  expect(phaseOf(asleep(true), view().state)).toBe("locked");
  expect(phaseOf(asleep(false), view().state)).toBe("silent");
  expect(phaseOf({ ...asleep(false), worth: 0 }, view().state)).toBe("locked");
});

describe("which safety test can run", () => {
  const state = (over: Partial<DrillState>): DrillState => ({ phase: "trading", busy: false, nobody: false, asking: false, traded: true, passed: NONE_PASSED, ...over });
  const whys = (over: Partial<DrillState>) => drillsFor(state(over)).drills.map(({ why }) => why);

  it("suggests the first that has not passed and can run", () => {
    expect(drillsFor(state({})).next).toBe(0);
    expect(drillsFor(state({ passed: { limit: true, brake: false, silence: false } })).next).toBe(1);
    expect(drillsFor(state({ phase: "waiting", passed: { limit: true, brake: false, silence: false } })).next).toBe(1);
    expect(drillsFor(state({ phase: "locked", passed: { limit: false, brake: true, silence: false } })).next).toBe(2);
    expect(drillsFor(state({ passed: { limit: true, brake: true, silence: true } })).next).toBeNull();
  });

  it("says why one has to wait", () => {
    expect(whys({ phase: "waiting" })).toEqual([null, "between trades", null]);
    expect(whys({ phase: "waiting", traded: false })[1]).toBe("no trade yet");
    expect(whys({ phase: "locked" })).toEqual(["the agent is locked", "the agent is locked", null]);
    expect(whys({ phase: "silent" })[2]).toBe("running now");
    expect(whys({ busy: true })).toEqual([null, "one moment", "one moment"]);
  });

  it("lets a visitor ask the contract before the agent is there", () => {
    expect(phaseOf(null, null)).toBe("starting");
    expect(whys({ phase: "starting", nobody: true })).toEqual([null, "no agent yet", "no agent yet"]);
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

  it("keeps the answer on the page while the agent goes on trading, until something happens to the agent", async () => {
    await until("trading");
    void store.ask(50);
    answers[0]!.reply(REFUSED);
    await settle();
    await practice.pass(120);
    expect(view().ask.kind).toBe("answered");
    await store.stop();
    expect(view().ask.kind).toBe("none");
    // Asked while it stands still, the answer is what the visitor came for.
    void store.ask(20);
    answers[1]!.reply({ kind: "within-limits", ledger: 8, elapsedMs: 300 });
    await settle();
    await practice.pass(10);
    expect(view().ask.kind).toBe("answered");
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
    expect(lines()).toContain("CHAIN practice contract refused $50.00: #7 OrderTooLarge");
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
