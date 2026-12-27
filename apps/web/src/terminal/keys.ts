import type { Tab } from "../app/route";
import type { WindowName } from "./terminal-context";

export type Command =
  | { readonly kind: "tab"; readonly tab: Tab }
  | { readonly kind: "window"; readonly window: WindowName }
  | { readonly kind: "tour" }
  /** Which of the three drills. What it does depends on where the drill is. */
  | { readonly kind: "drill"; readonly place: 0 | 1 | 2 };

export interface KeyBinding {
  readonly key: string;
  readonly name: string;
  readonly command: Command;
}

export const TAB_KEYS: readonly KeyBinding[] = [
  { key: "d", name: "Dashboard", command: { kind: "tab", tab: "dashboard" } },
  { key: "s", name: "Strategy", command: { kind: "tab", tab: "strategy" } },
  { key: "j", name: "Journal", command: { kind: "tab", tab: "journal" } },
  { key: "o", name: "Contract", command: { kind: "tab", tab: "contract" } },
];

export const MONEY_KEYS: readonly KeyBinding[] = [
  { key: "w", name: "Withdraw", command: { kind: "window", window: "withdraw" } },
  { key: "l", name: "Move limit", command: { kind: "window", window: "limit" } },
  { key: "a", name: "Add money", command: { kind: "window", window: "add" } },
  { key: "p", name: "Stop", command: { kind: "window", window: "stop" } },
];

export const DRILL_KEYS: readonly KeyBinding[] = [
  { key: "b", name: "Break the limit", command: { kind: "drill", place: 0 } },
  { key: "c", name: "Crash the market, then restart it", command: { kind: "drill", place: 1 } },
  { key: "x", name: "Kill the agent, close it, start over", command: { kind: "drill", place: 2 } },
];

export const TOUR_KEY: KeyBinding = { key: "t", name: "Tour", command: { kind: "tour" } };

const HELP: KeyBinding = { key: "?", name: "Keys", command: { kind: "window", window: "keys" } };

const BINDINGS = new Map([...TAB_KEYS, ...MONEY_KEYS, ...DRILL_KEYS, TOUR_KEY, HELP].map((binding) => [binding.key, binding.command]));

export interface Press {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
}

interface Place {
  /** Someone is writing in a field. */
  readonly typing: boolean;
  /** A window is open over the page. */
  readonly covered: boolean;
}

/** What a key does. Null while someone types, with a modifier, or behind a window. */
export function commandFor({ key, ctrlKey, metaKey, altKey, repeat }: Press, { typing, covered }: Place): Command | null {
  if (covered || repeat || altKey) return null;
  if (ctrlKey || metaKey) return key.toLowerCase() === "k" && ctrlKey !== metaKey ? { kind: "window", window: "commands" } : null;
  return typing ? null : (BINDINGS.get(key.toLowerCase()) ?? null);
}

const FIELDS = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='combobox'], [role='listbox'], [role='option']";

export const isTyping = (target: EventTarget | null): boolean => target instanceof Element && target.closest(FIELDS) !== null;
