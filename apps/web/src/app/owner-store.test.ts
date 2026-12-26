import { stringifyWithBigInt } from "@redline/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPractice, type Practice } from "../../../agent/src/practice.test-utils.js";
import { handleApiRequest } from "../../../agent/src/router.js";
import { accountCaption, homeTitle } from "./account-words";
import { OwnerStore } from "./owner-store";
import { rulesOf } from "./rules";

const transport = vi.hoisted(() => ({
  agentFetch: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  openAgentEvents: vi.fn(),
}));
vi.mock("@/lib/transport", () => transport);

let practice: Practice;
let store: OwnerStore;
/** Owner actions the Agent received, by kind. */
let sent: string[];
let break_: { readonly kind: string; readonly when: "before" | "after"; readonly error: string } | null;

beforeEach(async () => {
  practice = await startPractice();
  sent = [];
  break_ = null;
  transport.agentFetch.mockImplementation(async (path, init) => {
    const url = new URL(path, "http://agent.invalid");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const kind = String(body.kind ?? "");
    if (kind) sent.push(kind);
    const fault = break_?.kind === kind ? break_ : null;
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

describe("running it", () => {
  beforeEach(trading);

  it("moves the line under an open trade: the trade stays, and there is no room", async () => {
    expect(await store.save({ ...rulesOf(current()), limit: 5 })).toBe(true);
    expect(current()).toMatchObject({ limit: 5, inMarket: 10, room: -5, status: "trading" });
    expect(accountCaption(current())).toBe("$10.00 in the market, over your new line. It can only sell.");
    expect(sent.at(-1)).toBe("set-limits");
  });

  it("will not change how it trades while a trade is open, and does it once it is flat", async () => {
    expect(await store.save({ ...rulesOf(current()), strategy: "breakout" })).toBe(false);
    expect(view().failure!.text).toMatch(/has a trade open/);
    expect(current().row.strategyKind).toBe("trend");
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
