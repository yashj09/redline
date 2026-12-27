import { usd } from "../lib/money";
import type { Account } from "./account";
import { ASKED_LIMIT, type Ask } from "./ask";
import type { DrillAction, Drills, Phase, Place } from "./drills";
import type { Payout } from "./owner-view";

/** Everything the status panel can ask someone to do. */
export type Act =
  | DrillAction
  /** The same question to the contract, after it got no answer. */
  | "ask-again"
  | "restart" | "close" | "start" | "setup" | "rules" | "loan" | "withdraw" | "add" | "journal" | "retry"
  /** Puts away the news about another account. */
  | "seen";

export interface Step {
  readonly label: string;
  /** Null when there is nothing to press, and the label says what to wait for. */
  readonly act: Act | null;
  readonly key: string | null;
}

export type Tone = "plain" | "line" | "brake" | "gain";

export interface Receipt {
  readonly kind: "receipt";
  readonly lines: readonly (readonly [name: string, amount: string])[];
  readonly total: { readonly name: string; readonly amount: string; readonly tone: Tone } | null;
}

/** The one thing that shows it. Those that hold nothing draw what the view holds. */
export type Evidence =
  | { readonly kind: "limit" }
  | { readonly kind: "brake" }
  /** Seconds of the reader's own clock. */
  | { readonly kind: "countdown"; readonly left: number; readonly of: number }
  | Receipt
  /** What closing the account would pay. It is worked out where it is drawn. */
  | { readonly kind: "closing" }
  | { readonly kind: "quote"; readonly text: string };

export type StatusKind =
  | "offline" | "starting" | "no-agent"
  | "trading" | "waiting" | "no-price" | "too-little" | "cannot-trade"
  | "asking" | "refused" | "fine" | "no-answer"
  | "falling" | "closing-only" | "locked" | "stopped" | "empty"
  | "silent" | "claimable" | "closed" | "returned" | "owes"
  | "expired" | "paused" | "error" | "guarding" | "ending";

/** What is going on, what it means for the money, what shows it, and what to do next. */
export interface Status {
  readonly kind: StatusKind;
  readonly tone: Tone;
  readonly title: string;
  readonly text: string;
  readonly evidence: Evidence;
  readonly step: Step;
  /** Other ways on, less loud. */
  readonly more: readonly Step[];
  /** The three tests stand beside the step. A decision of the owner's stands alone. */
  readonly tests: boolean;
}

export interface Situation {
  readonly account: Account | null;
  readonly phase: Phase;
  readonly drills: Drills;
  readonly next: Place | null;
  readonly live: boolean;
  readonly offline: string | null;
  readonly ask: Ask;
  readonly payout: Payout | null;
  /** The owner set this agent up, rather than the page. */
  readonly theirs: boolean;
  /** What the agent on screen is called. */
  readonly name: string;
  readonly traded: boolean;
  readonly priced: boolean;
  /** Another agent of the owner's waits for them. */
  readonly elsewhere: boolean;
  /** Real seconds until anyone may close the account. */
  readonly closableIn: number;
  readonly clockSpeed: number;
}

/** Turns a situation into a status. */
export type StatusReader = (situation: Situation) => Status;

/** What the panel says until the words for everything else have loaded. */
export const STARTING: Status = {
  kind: "starting", tone: "plain", title: "Starting the agent", evidence: { kind: "limit" }, more: [], tests: true,
  text: `It will trade for you in a moment. A Stellar contract refuses anything over ${usd(ASKED_LIMIT)}.`,
  step: { label: "Test a $50 order", act: "break", key: "b" },
};

const KEYS: Partial<Readonly<Record<Act, string>>> = {
  break: "b", crash: "c", restart: "c", kill: "x", close: "x", start: "x",
  setup: "s", rules: "s", journal: "j", loan: "o", withdraw: "w", add: "a",
};
/** On testnet these move real test money, so they take a press and not a letter. */
const NO_KEY_LIVE: ReadonlySet<Act> = new Set<Act>(["crash", "restart", "kill", "close", "start"]);

export const keyOf = (act: Act, live: boolean): string | null => (live && NO_KEY_LIVE.has(act) ? null : (KEYS[act] ?? null));

/** What a letter does: what the button in sight with that letter would. Null when none has it. */
export function actFor(letter: string, { step, more, tests }: Status, drills: Drills, live: boolean): Act | null {
  const shown = [step, ...more].find(({ key, act }) => key === letter && act !== null);
  if (shown) return shown.act;
  const drill = tests ? drills.find(({ action }) => keyOf(action, live) === letter) : undefined;
  return drill?.why === null ? drill.action : null;
}
