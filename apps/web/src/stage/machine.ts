import type { ContractAnswer } from "../lib/contract-check";
import type { ConsoleState, ContractId, StrategyRow } from "../lib/wire";
import { frameOf, phaseOf, type Frame, type Phase } from "./frame";

export const LIMIT = 20;
export const MIN_ASK = 1;
export const MAX_ASK = 99.99;
export const AUTO_ASK = 50;
const AUTO_DRAG_MS = 750;
const LEDGER_SECONDS = 5;
const PRICE_PATIENCE_MS = 6_000;

/** At 10x the Agent brakes, sells and locks within a second. Each step stays up long enough to read. */
const HOLD_MS: Partial<Record<Phase, number>> = { falling: 1_300, "closing-only": 1_500 };

export interface Beat {
  readonly phase: Phase;
  readonly frame: Frame;
}

export type Ask =
  | { readonly kind: "none" }
  | { readonly kind: "dragging"; readonly amount: number; readonly auto: AutoDrag | null }
  | { readonly kind: "asking"; readonly amount: number; readonly id: number; readonly since: number }
  | { readonly kind: "answered"; readonly amount: number; readonly answer: ContractAnswer };

interface AutoDrag {
  readonly from: number;
  readonly since: number;
}

export interface CheckIn {
  readonly ledger: number;
  /** Page time of the last check-in, and how long the contract waits for the next one. */
  readonly at: number;
  readonly windowMs: number;
}

export type Command = "crash" | "kill" | "restart" | "close";
export type Trouble = "agent" | "price";

export interface Payout {
  readonly returned: number;
  readonly fee: number;
}

export interface StageState {
  /** Goes up each time the visitor starts over, so replies meant for an earlier run are dropped. */
  readonly run: number;
  readonly startedAt: number;
  readonly mandate: ContractId | null;
  /** The first beat is on stage. The rest have already happened and wait their turn. */
  readonly beats: readonly [Beat, ...Beat[]];
  readonly shownAt: number;
  readonly checkIn: CheckIn | null;
  readonly clockSpeed: number;
  readonly priceBeforeCrash: number | null;
  /** It has had a trade open, so an empty stage means it is between two. */
  readonly traded: boolean;
  readonly pending: Command | null;
  readonly payout: Payout | null;
  readonly trouble: Trouble | null;
  readonly ask: Ask;
  readonly asks: number;
  readonly refusedOnce: boolean;
  readonly crashedOnce: boolean;
}

export type StageEvent =
  | { readonly type: "start" }
  | { readonly type: "started"; readonly run: number; readonly mandate: ContractId }
  | { readonly type: "start-failed"; readonly run: number }
  | { readonly type: "engine"; readonly state: ConsoleState }
  | { readonly type: "command"; readonly command: Command }
  | { readonly type: "command-done"; readonly run: number; readonly payout?: Payout }
  | { readonly type: "tick" }
  | { readonly type: "grab" }
  | { readonly type: "drag"; readonly amount: number }
  | { readonly type: "release" }
  | { readonly type: "cancel" }
  | { readonly type: "break" }
  | { readonly type: "try"; readonly amount: number }
  | { readonly type: "answer"; readonly id: number; readonly answer: ContractAnswer };

const NO_ASK: Ask = { kind: "none" };
const EMPTY_FRAME: Frame = { at: 0, held: 0, equity: 0, loss: 0, brake: 0, fee: 0, price: null };

export function newRun(run: number, now: number): StageState {
  return {
    run,
    startedAt: now,
    mandate: null,
    beats: [{ phase: "waiting", frame: EMPTY_FRAME }],
    shownAt: now,
    checkIn: null,
    clockSpeed: 1,
    priceBeforeCrash: null,
    traded: false,
    pending: null,
    payout: null,
    trouble: null,
    ask: NO_ASK,
    asks: 0,
    refusedOnce: false,
    crashedOnce: false,
  };
}

const last = (state: StageState): Beat => state.beats[state.beats.length - 1]!;
export const onStage = (state: StageState): Beat => state.beats[0];

export function canAsk(state: StageState): boolean {
  const { phase } = onStage(state);
  return (phase === "waiting" || phase === "trading") && state.beats.length === 1 && !state.pending;
}

export function canCommand(state: StageState, command: Command): boolean {
  if (state.pending || !state.mandate || state.beats.length > 1) return false;
  const { phase } = onStage(state);
  switch (command) {
    case "crash":
      return phase === "trading";
    case "kill":
      return phase === "waiting" || phase === "trading" || phase === "locked";
    case "restart":
      return phase === "locked";
    case "close":
      return phase === "claimable";
  }
}

const clampAsk = (amount: number) =>
  Math.round(Math.min(MAX_ASK, Math.max(MIN_ASK, amount)) * 100) / 100;

const STORY: readonly Phase[] = ["trading", "falling", "closing-only", "locked"];

/** The steps the Agent must have gone through to get from one phase to the next. */
function stepsBetween(from: Beat, phase: Phase, frame: Frame): Beat[] {
  const braked = frame.loss > frame.brake;
  const start = STORY.indexOf(from.phase);
  const end = STORY.indexOf(phase);
  if (!braked || start < 0 || end <= start) return [{ phase, frame }];
  return STORY.slice(start + 1, end + 1).map((step) =>
    step === phase ? { phase, frame } : { phase: step, frame: { ...frame, held: from.frame.held } },
  );
}

/** The Agent brakes on the very price that tripped it, so that price and loss belong to the fall. */
function leave(beat: Beat, next: Frame): Beat {
  if (beat.phase !== "falling" || next.loss <= next.brake) return beat;
  return { ...beat, frame: { ...beat.frame, loss: next.loss, price: next.price } };
}

/** A frame that is right for its phase after the engine has moved the money on. */
function settle(previous: Beat, phase: Phase, frame: Frame): Frame {
  if (phase === "closed") return { ...frame, held: 0, equity: previous.frame.equity };
  // The daily loss starts from zero again at midnight, but the loss that locked the Agent stands.
  if (phase === "locked" && previous.phase === "locked") {
    return { ...frame, loss: Math.max(frame.loss, previous.frame.loss) };
  }
  return frame;
}

function trackCheckIn(state: StageState, row: StrategyRow, clockSpeed: number, now: number): CheckIn {
  const { lastLedger, currentLedger, lapsesAtLedger } = row.heartbeat;
  if (state.checkIn?.ledger === lastLedger) return state.checkIn;
  const ledgerMs = (LEDGER_SECONDS * 1000) / clockSpeed;
  return {
    ledger: lastLedger,
    at: now - Math.max(0, currentLedger - lastLedger) * ledgerMs,
    windowMs: (lapsesAtLedger - lastLedger) * ledgerMs,
  };
}

function followEngine(state: StageState, engine: ConsoleState, now: number): StageState {
  const row = engine.strategies.find((candidate) => candidate.mandateId === state.mandate);
  if (!row) {
    // Another tab on the same local Agent started over. News still on its way from the last run is older.
    const other = state.mandate && engine.now > last(state).frame.at + 5 ? engine.strategies[0] : undefined;
    if (!other) return state;
    return followEngine({ ...newRun(state.run, now), mandate: other.mandateId }, engine, now);
  }

  const tail = last(state);
  const phase = phaseOf(engine, row);
  // The payout arrives with the reply to the close request, just after the account shows as closed.
  if (phase === "closed" && state.pending === "close" && !state.payout) return state;

  const frame = settle(tail, phase, frameOf(engine, row));
  const beats = (phase === tail.phase
    ? [...state.beats.slice(0, -1), { phase, frame }]
    : [...state.beats.slice(0, -1), leave(tail, frame), ...stepsBetween(tail, phase, frame)]) as [Beat, ...Beat[]];

  return advance({
    ...state,
    beats,
    clockSpeed: engine.clockSpeed,
    checkIn: trackCheckIn(state, row, engine.clockSpeed, now),
    traded: state.traded || phase === "trading",
    priceBeforeCrash: tail.phase === "trading" || tail.phase === "waiting" ? tail.frame.price : state.priceBeforeCrash,
    trouble: frame.price === null ? state.trouble : null,
  }, now);
}

function advance(state: StageState, now: number): StageState {
  let { beats, shownAt } = state;
  while (beats.length > 1 && now - shownAt >= (HOLD_MS[beats[0].phase] ?? 0)) {
    beats = beats.slice(1) as [Beat, ...Beat[]];
    shownAt = now;
  }
  if (beats === state.beats) return state;
  const phase = beats[0].phase;
  return {
    ...state,
    beats,
    shownAt,
    crashedOnce: state.crashedOnce || phase === "locked",
    ask: phase === "waiting" || phase === "trading" ? state.ask : NO_ASK,
  };
}

function tick(state: StageState, now: number): StageState {
  const next = advance(state, now);
  const { ask } = next;
  if (ask.kind === "dragging" && ask.auto) {
    const progress = Math.min(1, (now - ask.auto.since) / AUTO_DRAG_MS);
    return progress < 1
      ? { ...next, ask: { ...ask, amount: clampAsk(ask.auto.from + (AUTO_ASK - ask.auto.from) * progress ** 2) } }
      : askFor(next, AUTO_ASK, now);
  }
  const waitingForPrice = next.mandate && !next.trouble && onStage(next).frame.price === null;
  return waitingForPrice && now - next.startedAt > PRICE_PATIENCE_MS ? { ...next, trouble: "price" } : next;
}

function askFor(state: StageState, amount: number, now: number): StageState {
  const id = state.asks + 1;
  return { ...state, asks: id, ask: { kind: "asking", amount: clampAsk(amount), id, since: now } };
}

/** What happens next. An event that does not apply returns the same state. */
export function reduce(state: StageState, event: StageEvent, now: number): StageState {
  const { ask } = state;
  switch (event.type) {
    case "start":
      return { ...newRun(state.run + 1, now), asks: state.asks };
    case "started":
      return event.run === state.run ? { ...state, mandate: event.mandate, startedAt: now } : state;
    case "start-failed":
      return event.run === state.run ? { ...state, trouble: "agent" } : state;
    case "engine":
      return followEngine(state, event.state, now);
    case "command":
      if (!canCommand(state, event.command)) return state;
      return {
        ...state,
        ask: NO_ASK,
        pending: event.command,
        ...(event.command === "restart" ? { crashedOnce: true } : {}),
      };
    case "command-done":
      if (event.run !== state.run) return state;
      return { ...state, pending: null, payout: event.payout ?? state.payout };
    case "tick":
      return tick(state, now);
    case "grab":
      if (!canAsk(state) || ask.kind === "asking") return state;
      return { ...state, ask: { kind: "dragging", amount: clampAsk(onStage(state).frame.held), auto: null } };
    case "drag":
      if (ask.kind !== "dragging" || ask.auto) return state;
      return { ...state, ask: { ...ask, amount: clampAsk(event.amount) } };
    case "release":
      return ask.kind === "dragging" && !ask.auto ? askFor(state, ask.amount, now) : state;
    case "cancel":
      return ask.kind === "dragging" ? { ...state, ask: NO_ASK } : state;
    case "break":
      if (!canAsk(state) || ask.kind === "asking" || (ask.kind === "dragging" && ask.auto)) return state;
      return {
        ...state,
        ask: {
          kind: "dragging",
          amount: clampAsk(onStage(state).frame.held),
          auto: { from: onStage(state).frame.held, since: now },
        },
      };
    case "try":
      return canAsk(state) && ask.kind !== "asking" ? askFor(state, event.amount, now) : state;
    case "answer":
      if (ask.kind !== "asking" || ask.id !== event.id) return state;
      return {
        ...state,
        ask: { kind: "answered", amount: ask.amount, answer: event.answer },
        refusedOnce: state.refusedOnce || event.answer.kind === "refused",
      };
  }
}
