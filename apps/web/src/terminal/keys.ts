import type { Tab } from "../app/route";
import type { WindowName } from "./terminal-context";

export type Command =
  | { readonly kind: "tab"; readonly tab: Tab }
  | { readonly kind: "window"; readonly window: WindowName }
  | { readonly kind: "tour" }
  /** Presses what the status panel shows with this letter. */
  | { readonly kind: "press"; readonly key: string };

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
  { key: "p", name: "Stop agent", command: { kind: "window", window: "stop" } },
];

export const TEST_KEYS: readonly KeyBinding[] = [
  { key: "b", name: "Test a $50 order", command: { kind: "press", key: "b" } },
  { key: "c", name: "Crash the market, then restart the agent", command: { kind: "press", key: "c" } },
  { key: "x", name: "Silence the agent, close it, start over", command: { kind: "press", key: "x" } },
];

export const DETAILS_KEY: KeyBinding = { key: "i", name: "Details", command: { kind: "window", window: "details" } };

export const TOUR_KEY: KeyBinding = { key: "t", name: "Tour", command: { kind: "tour" } };

const HELP: KeyBinding = { key: "?", name: "Keys", command: { kind: "window", window: "keys" } };

const BINDINGS = new Map([...TAB_KEYS, ...MONEY_KEYS, ...TEST_KEYS, DETAILS_KEY, TOUR_KEY, HELP].map((binding) => [binding.key, binding.command]));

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
