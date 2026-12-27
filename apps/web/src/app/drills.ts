import type { ConsoleState } from "../lib/wire";
import { usd } from "../lib/money";
import type { Account } from "./account";
import { fuseSeconds } from "./fuse";
import { isEmpty } from "./account-words";
import type { Payout } from "./owner-view";

/** Where a drill is, in the order a visitor can live through it. */
export type Phase = "starting" | "waiting" | "trading" | "falling" | "closing-only" | "locked" | "silent" | "claimable" | "closed";

const CRASHES = new Set(["crash", "flash-crash"]);

export function phaseOf(account: Account | null, state: ConsoleState | null): Phase {
  if (!account || !state) return "starting";
  const { row } = account;
  if (row.lifecycle === "Unwound") return "closed";
  if (!row.heartbeat.sending || !row.agentRunning) return row.unwindable ? "claimable" : "silent";
  if (row.mode === "Stopped") return "locked";
  if (row.mode === "ReduceOnly") return "closing-only";
  if (row.usage.inMarket === 0n || row.mode === "Paused") return "waiting";
  return CRASHES.has(state.feed?.scenario ?? "") ? "falling" : "trading";
}

export type DrillAction = "break" | "crash" | "restart" | "kill" | "close" | "start" | "setup" | "loan";

export interface Drill {
  readonly label: string;
  /** Null while it does not apply. `why` then says so. */
  readonly action: DrillAction | null;
  readonly why: string;
}

export type Drills = readonly [Drill, Drill, Drill];

export interface DrillState {
  readonly phase: Phase;
  readonly busy: boolean;
  /** Nobody is starting an agent, so waiting does not help. */
  readonly nobody: boolean;
  /** On testnet the owner makes every agent, so the page cannot start one over by itself. */
  readonly live: boolean;
  /** The account has closed, and left a loan for its owner to repay. */
  readonly owes: boolean;
  /** The owner set this agent up. Starting over replaces the practice agent, which may be another one that still trades. */
  readonly theirs: boolean;
  readonly asking: boolean;
  /** It has had a trade open, so an empty account means it is between two. */
  readonly traded: boolean;
  readonly refusedOnce: boolean;
  readonly crashedOnce: boolean;
  /** Real seconds until anyone may close the account. */
  readonly closableIn: number;
}

const can = (label: string, action: DrillAction): Drill => ({ label, action, why: "" });
const cannot = (label: string, why: string): Drill => ({ label, action: null, why });

/** Which drills apply right now, and which one the page suggests next. */
export function drillsFor(state: DrillState): { readonly drills: Drills; readonly lead: 0 | 1 | 2 | null } {
  const { phase, busy, nobody, live, owes, theirs, asking, traded, refusedOnce, crashedOnce, closableIn } = state;
  const break_ = (why: string | null) => (why === null ? can("Break the limit", "break") : cannot("Break the limit", why));
  const crash = (why: string | null) => (why === null ? can("Crash the market", "crash") : cannot("Crash the market", why));
  const kill = (why: string | null) => (why === null ? can("Kill the agent", "kill") : cannot("Kill the agent", why));
  const wait = busy ? "one moment" : null;
  // Closing a silent account is not the only way on. Its owner can also wake the agent up.
  const revive = busy ? cannot("Start it again", "one moment") : can("Start it again", "restart");

  switch (phase) {
    case "starting":
      return {
        drills: [
          break_(asking ? "asking" : null),
          crash(nobody ? "no agent" : "starting"),
          live ? can("Set up an agent", "setup") : kill(nobody ? "no agent" : "starting"),
        ],
        lead: 0,
      };
    case "waiting":
    case "trading": {
      const lead = crashedOnce ? 2 : refusedOnce ? 1 : 0;
      return {
        drills: [
          break_(asking ? "asking" : null),
          crash(phase === "waiting" ? (traded ? "between trades" : "no trade yet") : wait),
          kill(wait),
        ],
        lead: phase === "waiting" && lead === 1 ? null : lead,
      };
    }
    case "falling":
    case "closing-only":
      return { drills: [break_("crash running"), crash("running"), kill("crash running")], lead: null };
    case "locked":
      return { drills: [break_("agent locked"), busy ? cannot("Restart it", "one moment") : can("Restart it", "restart"), kill(wait)], lead: busy ? null : 2 };
    case "silent":
      return {
        drills: [break_("agent is dead"), revive, cannot("Close it as a passer-by", closableIn > 0 ? `in ${Math.ceil(closableIn)} s` : "any second")],
        lead: null,
      };
    case "claimable":
      return {
        drills: [break_("agent is dead"), revive, busy ? cannot("Close it as a passer-by", "closing") : can("Close it as a passer-by", "close")],
        lead: 2,
      };
    case "closed": {
      const next = owes ? can("Repay the loan", "loan") : live || theirs ? can("Set up a new agent", "setup") : busy ? cannot("Start over", "starting") : can("Start over", "start");
      return { drills: [break_("account closed"), crash("account closed"), next], lead: 2 };
    }
  }
}

/** States no drill leads to, or that a drill cannot lead out of. Then the page says what the agent needs, in place of the drills. */
export const needsOwnerFirst = ({ status, needsYou }: Account): boolean =>
  ["paused", "error", "expired", "ended"].includes(status) || (status === "closing-only" && needsYou);

interface Showing {
  readonly live: boolean;
  /** The three buttons are there to be seen. */
  readonly onScreen: boolean;
}

/** On testnet only the question to the contract has a key. The others move real test money. */
export const hasKey = (place: number, live: boolean): boolean => !live || place === 0;

/** What a drill's key does: what its button on screen would. */
export const keyDrill = (place: 0 | 1 | 2, drills: Drills, { live, onScreen }: Showing): DrillAction | null =>
  onScreen && hasKey(place, live) ? drills[place].action : null;

export interface Headline {
  readonly text: string;
  /** Stands out after the text. */
  readonly strong: string;
  readonly tone: "line" | "brake" | "gain";
}

const PITCH: Headline = { text: "The agent trades on its own. Over your limit,", strong: "a Stellar contract says no.", tone: "line" };

const CALM: ReadonlySet<Phase> = new Set(["starting", "waiting", "trading"]);

/** The one line under the ticker. It says what this is, and then what is happening to the money. */
export function headlineFor(phase: Phase, account: Account | null, payout: Payout | null): Headline {
  // The news stays while the page shows another agent, unless that one has news of its own.
  if (payout?.by === "passer-by" && (payout.id === account?.id ? phase === "closed" : CALM.has(phase))) {
    return { text: `${usd(payout.amount)} came back to you.`, strong: `The passer-by got a ${usd(payout.fee)} fee.`, tone: "gain" };
  }
  if (!account) return PITCH;
  switch (phase) {
    case "falling":
      return { text: "The market is falling.", strong: `The agent brakes itself at a ${usd(account.brake)} loss.`, tone: "brake" };
    case "closing-only":
      return { text: "It hit its own brake.", strong: "It can sell, and it can\u2019t buy.", tone: "brake" };
    case "locked":
      if (account.status === "stopped") {
        return isEmpty(account)
          ? { text: "This agent has no money in it.", strong: "Add some, then start it.", tone: "brake" }
          : { text: "You stopped it.", strong: "Only you can start it again.", tone: "brake" };
      }
      return {
        text: account.lost > account.brakeSetAt ? `It lost ${usd(account.lost)}, past its ${usd(account.brakeSetAt)} brake, and locked itself.` : "It locked itself.",
        strong: "Only you can restart it.",
        tone: "brake",
      };
    case "silent":
      return { text: "It stopped checking in.", strong: `After ${account.silenceAllowed} s of silence, anyone can close it.`, tone: "brake" };
    case "claimable":
      return { text: `Anyone can close it now, for a ${usd(account.fee)} fee.`, strong: "The rest can only go to you.", tone: "gain" };
    case "closed":
      if (account.row.lending.loan) return { text: "This account is closed, and its loan is still open.", strong: "Repay it to get your XLM back.", tone: "brake" };
      return { text: "This account is closed.", strong: "What was left went back to your wallet.", tone: "gain" };
    default:
      return PITCH;
  }
}

/** Real seconds until the contract lets anyone close a silent account. */
export const closableIn = (account: Account | null, clockSpeed: number, now: number): number =>
  account ? fuseSeconds(account, clockSpeed, now) / clockSpeed : 0;
