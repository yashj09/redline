import { stringifyWithBigInt } from "@redline/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPractice, type Practice } from "../../../agent/src/practice.test-utils.js";
import { handleApiRequest } from "../../../agent/src/router.js";
import { accountCaption, homeTitle, nameOf } from "./account-words";
import { OwnerStore } from "./owner-store";
import { NEW_DRAFT, rulesOf } from "./rules";

const transport = vi.hoisted(() => ({
  agentFetch: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  openAgentEvents: vi.fn(),
}));
vi.mock("@/lib/transport", () => transport);

let practice: Practice;
let store: OwnerStore;
/** Owner actions the Agent received, by kind. */
let sent: string[];
/** The next request of this kind, or to this path, fails. */
let break_: { readonly kind: string; readonly when: "before" | "after"; readonly error: string } | null;

beforeEach(async () => {
  practice = await startPractice();
  sent = [];
  break_ = null;
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value),
  });
  transport.agentFetch.mockImplementation(async (path, init) => {
    const url = new URL(path, "http://agent.invalid");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const kind = String(body.kind ?? "");
    if (kind) sent.push(kind);
    const fault = break_?.kind === (kind || url.pathname) ? break_ : null;
    if (fault) break_ = null;
    if (fault?.when === "before") return Response.json({ error: fault.error }, { status: 409 });
    const { status, body: reply } = await handleApiRequest(practice.engine, {
      method: init?.method ?? "GET", path: url.pathname, query: url.searchParams, readBody: async () => body,
    });
    if (fault) throw new TypeError(fault.error);
    return new Response(stringifyWithBigInt(reply), { status });
  });
  transport.openAgentEvents.mockImplementation(() => {
    const events = new EventTarget();
    practice.engine.subscribe(({ event, data }) =>
      events.dispatchEvent(new MessageEvent(event, { data: stringifyWithBigInt(data) })));
    return events;
  });
  store = new OwnerStore();
  await practice.pass(1);
  await store.connectDemo();
});

afterEach(() => practice.stop());

const view = () => store.getView();
const current = () => view().accounts.current!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Lets the Agent's clock run until this is true, or for 60 of its seconds. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 60 && !done(); i += 1) await practice.pass(1);
  expect(done()).toBe(true);
}
async function trading(): Promise<void> {
  expect(await store.startSetup()).toBe(true);
  await until(() => current().inMarket === 10);
}

describe("setting up", () => {
  it("goes from nothing to a running agent with the rules the owner drew", async () => {
    store.setDraft({ limit: 15, deposit: 12.5, brake: 1 });
    await trading();
    expect(sent).toEqual(["deploy", "deposit", "set-mode"]);
    expect(current()).toMatchObject({ status: "trading", limit: 15, brake: 1, room: 5 });
    expect(view()).toMatchObject({ setup: null, failure: null, busy: null });
  });

  it.each([
    ["deploy", "deploy", "before"], ["deploy", "deploy", "after"],
    ["deposit", "deposit", "before"], ["deposit", "deposit", "after"],
    ["allow", "set-mode", "before"], ["allow", "set-mode", "after"],
  ] as const)("carries on after the %s step (%s) fails %s it landed, without doing anything twice", async (step, kind, when) => {
    break_ = { kind, when, error: "Failed to fetch" };
    expect(await store.startSetup()).toBe(false);
    expect(view().setup).toMatchObject({ step, failure: expect.stringMatching(/try again/i) });

    expect(await store.continueSetup()).toBe(true);
    expect(practice.engine.getState().strategies).toHaveLength(1);
    expect(practice.ownerBalance()).toBe(300_000_000n);
    expect(current()).toMatchObject({ worth: 20, row: { mode: "Normal", agentRunning: true } });
  });

  it("says what the wallet has when it is short, and takes a smaller amount from there", async () => {
    store.setDraft({ deposit: 60 });
    expect(await store.startSetup()).toBe(false);
    expect(view().failure!.text).toBe("Your wallet doesn\u2019t have that much USDC. It has $50.00. Put in less.");
    store.setSetupDeposit(30);
    expect(await store.continueSetup()).toBe(true);
    expect(current().worth).toBe(30);
    expect(practice.engine.getState().strategies).toHaveLength(1);
  });
});

describe("the setup after a reload", () => {
  const reload = async () => {
    store = new OwnerStore();
    await until(() => view().state !== null);
  };

  it("keeps every number the owner had picked", async () => {
    const picked = { limit: 35, deposit: 12.5, strategy: "breakout", brake: 1.25, fee: 0.2 };
    store.setDraft(picked);
    await reload();
    expect(view().draft).toEqual({ ...NEW_DRAFT, ...picked });
  });

  it("starts from the usual numbers again once an agent has been set up", async () => {
    store.setDraft({ limit: 35 });
    expect(await store.startSetup()).toBe(true);
    await reload();
    expect(view().draft).toEqual(NEW_DRAFT);
  });

  it.each(["not json", "null", '{"limit":"35","deposit":null,"extra":1}'])("ignores a kept draft it cannot use: %s", async (raw) => {
    sessionStorage.setItem("redline.draft", raw);
    await reload();
    expect(view().draft).toEqual(NEW_DRAFT);
  });
});

describe("running it", () => {
  beforeEach(trading);

  it("moves the line under an open trade: the trade stays, and there is no room", async () => {
    expect(await store.save(current().id, { ...rulesOf(current()), limit: 5 })).toBe(true);
    expect(current()).toMatchObject({ limit: 5, inMarket: 10, room: -5, status: "trading" });
    expect(accountCaption(current())).toBe("$10.00 in the market, over your new line. It can only sell.");
    expect(sent.at(-1)).toBe("set-limits");
  });

  it("will not change how it trades while a trade is open, and leaves the agent and its rules as they were", async () => {
    expect(await store.save(current().id, { ...rulesOf(current()), strategy: "breakout", limit: 30 })).toBe(false);
    expect(view().failure!.text).toMatch(/has a trade open/);
    expect(current()).toMatchObject({ limit: 20, status: "trading", row: { strategyKind: "trend", agentRunning: true } });
  });

  it("starts the agent again when changing how it trades fails after it was stopped", async () => {
    await store.crash();
    await until(() => current().status === "locked");
    break_ = { kind: "/api/agent/strategy", when: "before", error: "Changing strategy requires no open positions" };
    expect(await store.save(current().id, { ...rulesOf(current()), strategy: "breakout" })).toBe(false);
    expect(current().row).toMatchObject({ strategyKind: "trend", agentRunning: true });
  });

  it("locks itself in a crash, says so, and trades again when the owner lets it", async () => {
    await store.crash();
    await until(() => current().status === "locked");
    expect(current()).toMatchObject({ needsYou: true, inMarket: 0, brake: 0.5 });
    expect(current().lost).toBeGreaterThan(0.5);
    expect(await store.again()).toBe(true);
    expect(current()).toMatchObject({ status: "trading", needsYou: false });
    await until(() => current().inMarket > 0);
  });

  it("is stopped, not locked, when the owner does it, and keeps the trade", async () => {
    await store.stop();
    expect(current()).toMatchObject({ status: "stopped", needsYou: false, inMarket: 10 });
    expect(homeTitle(view().accounts)[0]).toBe("Stopped.");
  });

  it("goes quiet, can be closed by a passer-by, and shows what really came back", async () => {
    await store.silence();
    expect(current()).toMatchObject({ status: "quiet", needsYou: true });
    await until(() => current().row.unwindable !== null);
    const before = practice.ownerBalance();
    expect(await store.closeAsPasserBy()).toBe(true);
    const { payout } = view();
    expect(payout).toMatchObject({ by: "passer-by", fee: 0.1, sold: true, left: 0 });
    expect(payout!.amount).toBeCloseTo(Number(practice.ownerBalance() - before) / 1e7, 2);
    expect(current().status).toBe("closed");
  });

  it("starts again after going quiet, with the same trade", async () => {
    await store.silence();
    expect(await store.again()).toBe(true);
    expect(current()).toMatchObject({ status: "trading", inMarket: 10 });
  });
});

describe("taking money out", () => {
  beforeEach(trading);

  it("takes a part and leaves the trade open", async () => {
    const { worth } = current();
    expect(await store.take(10)).toBe(true);
    expect(view().payout).toMatchObject({ amount: 10, left: expect.closeTo(worth - 10, 1), sold: false });
    expect(current()).toMatchObject({ inMarket: 10, status: "trading" });
  });

  it("waits out a fresh trade's lock, then closes the account for the amount that arrived", async () => {
    const before = practice.ownerBalance();
    let finished: boolean | null = null;
    void store.takeAll().then((ok) => { finished = ok; });
    while (finished === null) {
      await practice.pass(5);
      await settle();
      if (view().waiting?.startsWith("It can be sold")) expect(current()).toMatchObject({ status: "ended", inMarket: 10 });
    }
    expect(finished).toBe(true);
    expect(view().payout!.amount).toBeCloseTo(Number(practice.ownerBalance() - before) / 1e7, 2);
    expect(view().payout).toMatchObject({ sold: true, left: 0, by: "owner" });
    expect(sent.filter((kind) => kind === "kill")).toHaveLength(1);
    expect(homeTitle(view().accounts)).toEqual(["Your agent is closed."]);
  });
});

describe("closing it in two signatures", () => {
  beforeEach(async () => {
    await trading();
    await practice.pass(40);
  });

  it("says the agent is stopped for good when only the first one is given, and finishes later", async () => {
    break_ = { kind: "unwind", when: "before", error: "The user rejected this request." };
    expect(await store.takeAll()).toBe(false);
    expect(view().failure!.text).toMatch(/stopped for good.*still in the account.*didn\u2019t approve/);
    expect(view().failure!.text).not.toMatch(/nothing was sent/);
    expect(current()).toMatchObject({ status: "ended", needsYou: true });

    expect(await store.takeAll()).toBe(true);
    expect(sent.filter((kind) => kind === "kill")).toHaveLength(1);
    expect(view().payout).toMatchObject({ closed: true, sold: true });
  });

  it("says nothing was sent when the first one is refused", async () => {
    break_ = { kind: "kill", when: "before", error: "The user rejected this request." };
    expect(await store.takeAll()).toBe(false);
    expect(view().failure!.text).toMatch(/nothing was sent/);
    expect(current().status).toBe("trading");
  });
});

describe("an agent whose time is up", () => {
  const LEDGERS = 25;
  const daysLeft = () => (current().row.limits.expiresAtLedger - current().row.heartbeat.currentLedger) / 17_280;

  beforeEach(async () => {
    store.setDraft({ days: LEDGERS / 17_280 });
    expect(await store.startSetup()).toBe(true);
    await practice.pass(LEDGERS * 5 + 10);
    expect(current().status).toBe("expired");
  });

  it("offers 30 more days, and gets them with nothing else changed", async () => {
    const rules = rulesOf(current());
    expect(rules.days).toBe(30);
    expect(await store.save(current().id, rules)).toBe(true);
    expect(daysLeft()).toBeCloseTo(30, 1);
    expect(current().status).toBe("trading");
  });

  it("can have its rules changed, for as long as the owner says", async () => {
    expect(await store.save(current().id, { ...rulesOf(current()), limit: 12, days: 7 })).toBe(true);
    expect(daysLeft()).toBeCloseTo(7, 1);
    expect(current()).toMatchObject({ status: "trading", limit: 12 });
  });
});

describe("with two agents", () => {
  const ids = () => view().accounts.open.map(({ id }) => id);
  const enrich = (mandateId: string) =>
    practice.post("/api/owner/actions", { kind: "deposit", mandateId, amount: "150000000" });

  beforeEach(async () => {
    for (const deposit of [15, 10]) {
      store.setDraft({ deposit, strategy: "carry" });
      expect(await store.startSetup()).toBe(true);
    }
  });

  it("stays on the agent it shows when another one becomes worth more", async () => {
    store.choose(null);
    const [first, second] = ids();
    expect(current().id).toBe(first);
    await enrich(second!);
    await practice.pass(5);
    expect(current().id).toBe(first);
    await store.take(5);
    expect(view().accounts.open.map(({ worth }) => worth)).toEqual([10, 25]);
  });

  it("shows the same agent after a reload", async () => {
    const [first, second] = ids();
    store.choose(second!);
    store = new OwnerStore();
    await until(() => view().state !== null);
    expect([first, current().id]).toEqual([first, second]);
  });

  it("saves an edit to the agent it was made on, and drops it on the way to another", async () => {
    const [first, second] = ids();
    store.choose(first!);
    const rules = { ...rulesOf(current()), limit: 33 };
    store.setEdit({ id: first!, rules });
    store.choose(second!);
    expect(view().edit).toBeNull();
    expect(await store.save(first!, rules)).toBe(true);
    expect(view().accounts.open.map(({ limit }) => limit)).toEqual([33, 20]);
  });
});

describe("with two agents that follow the trend", () => {
  beforeEach(async () => {
    for (const deposit of [20, 15]) {
      store.setDraft({ deposit });
      expect(await store.startSetup()).toBe(true);
    }
  });

  const close = async () => {
    await store.silence();
    await practice.pass(20);
    await until(() => current().row.unwindable !== null);
    expect(await store.closeAsPasserBy()).toBe(true);
    expect(current().status).toBe("closed");
  };

  it("counts what the other one holds when the one it shows closes, and shows that one on Home", async () => {
    const [first, second] = view().accounts.open;
    expect(current().id).toBe(second!.id);
    await close();
    expect(homeTitle(view().accounts)).toEqual([expect.stringMatching(/^You have \$(19|20)\.\d\d\.$/), "Nothing needs you."]);
    store.showOpen();
    expect(current().id).toBe(first!.id);
  });

  it("still shows a closed one when it is the last", async () => {
    await close();
    store.showOpen();
    await close();
    store.showOpen();
    expect(homeTitle(view().accounts)).toEqual(["Your agent is closed."]);
  });

  it("tells them apart by name, and keeps the names when one closes", async () => {
    const names = () => view().accounts.all.map((account) => nameOf(account, view().options));
    expect(names()).toEqual(["Follow the trend", "Follow the trend 2"]);
    store.choose(view().accounts.open[0]!.id);
    await close();
    expect(names()).toEqual(["Follow the trend", "Follow the trend 2"]);
  });

  it("says a stopped one that still holds a trade needs the owner", async () => {
    await until(() => current().inMarket > 0);
    await store.stop();
    expect(homeTitle(view().accounts)[1]).toBe("One needs you.");
  });
});

it("draws three agents, picks the chosen one, and adds up what they are worth", async () => {
  for (const deposit of [20, 15, 10]) {
    store.setDraft({ deposit, strategy: deposit === 15 ? "carry" : "trend" });
    expect(await store.startSetup()).toBe(true);
  }
  const { shown } = view().accounts;
  expect(shown.map(({ worth }) => Math.round(worth))).toEqual([20, 15, 10]);
  expect(homeTitle(view().accounts)).toEqual([expect.stringMatching(/^You have \$4[45]\.\d\d\.$/), "Nothing needs you."]);
  store.choose(shown[1]!.id);
  expect(current().row.strategyKind).toBe("carry");
  store.choose(shown[0]!.id);
  await store.silence();
  expect(homeTitle(view().accounts)[1]).toBe("One needs you.");
});
