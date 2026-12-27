import { describe, expect, it } from "vitest";
import { commandFor, type Press } from "./keys";

const press = (key: string, over: Partial<Press> = {}): Press => ({ key, ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...over });
const FREE = { typing: false, covered: false };

describe("the keys", () => {
  it.each([
    ["d", { kind: "tab", tab: "dashboard" }], ["s", { kind: "tab", tab: "strategy" }],
    ["j", { kind: "tab", tab: "journal" }], ["o", { kind: "tab", tab: "contract" }],
    ["b", { kind: "press", key: "b" }], ["c", { kind: "press", key: "c" }], ["x", { kind: "press", key: "x" }], ["i", { kind: "window", window: "details" }],
    ["w", { kind: "window", window: "withdraw" }], ["l", { kind: "window", window: "limit" }], ["?", { kind: "window", window: "keys" }], ["t", { kind: "tour" }],
  ])("%s", (key, command) => expect(commandFor(press(key), FREE)).toEqual(command));

  it("work with caps lock on", () => {
    expect(commandFor(press("B"), FREE)).toEqual({ kind: "press", key: "b" });
  });

  it.each([
    ["while someone types", press("b"), { ...FREE, typing: true }],
    ["behind a window", press("b"), { ...FREE, covered: true }],
    ["with Ctrl, which may copy or close", press("c", { ctrlKey: true }), FREE],
    ["with Cmd", press("w", { metaKey: true }), FREE],
    ["with Alt", press("d", { altKey: true }), FREE],
    ["again while held down", press("x", { repeat: true }), FREE],
    ["that mean nothing", press("q"), FREE],
  ])("do nothing %s", (_, key, place) => expect(commandFor(key, place)).toBeNull());

  it("open every command with Ctrl or Cmd and K, even from a field, but not over a window", () => {
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(commandFor(press("k", modifier), { ...FREE, typing: true })).toEqual({ kind: "window", window: "commands" });
      expect(commandFor(press("k", modifier), { ...FREE, covered: true })).toBeNull();
    }
  });
});
