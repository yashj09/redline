import { describe, expect, it } from "vitest";
import type { Tab } from "../app/route";
import type { Task } from "../app/owner-view";
import { failsAtTop, holds, taskIn } from "./failure-place";
import type { WindowName } from "./terminal-context";

const TASKS: Readonly<Record<Task, true>> = {
  "connect-demo": true, "connect-wallet": true, demo: true, setup: true, save: true, again: true, stop: true, add: true, take: true, crash: true,
  rally: true, "live-price": true, "too-much": true, silence: true, "passer-by": true, explain: true, recall: true, "open-loan": true,
  "close-loan": true, "adopt-loan": true, refinance: true,
};
const top = (task: Task, tab: Tab, open: WindowName | null = null) => failsAtTop(task, { tab, open });

describe("a task that failed", () => {
  it("is always told somewhere: on the dashboard with no window open, that is the top", () => {
    for (const task of Object.keys(TASKS) as Task[]) expect(top(task, "dashboard")).toBe(true);
  });

  it("is told in its own window while that is open, and at the top after the owner looks elsewhere", () => {
    expect(top("take", "dashboard", "withdraw")).toBe(false);
    expect(top("add", "journal", "add")).toBe(false);
    expect(top("add", "journal", "withdraw")).toBe(true);
    expect(top("save", "strategy")).toBe(false);
    expect(top("save", "journal")).toBe(true);
    expect(top("explain", "journal")).toBe(false);
    expect(top("open-loan", "contract")).toBe(false);
    expect(top("open-loan", "strategy")).toBe(true);
  });
});

describe("a window", () => {
  it("cannot be put away while its own action runs", () => {
    expect((["withdraw", "add", "limit", "stop", "close"] as const).map((name) => taskIn(name))).toEqual(["take", "add", "save", "stop", "passer-by"]);
    expect(holds("withdraw", "take")).toBe(true);
    expect(holds("add", "add")).toBe(true);
    expect(holds("add", "take")).toBe(false);
    expect(holds("keys", "take")).toBe(false);
    expect(holds("limit", null)).toBe(false);
  });
});
