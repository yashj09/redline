import type { Act } from "../practice/acts";
import { secondsSilent } from "./check-in";
import type { Phase } from "./frame";
import { canAsk, LIMIT, onStage, type Ask, type StageState } from "./machine";
import { shortUsd, usd } from "./money";
import { movesFor, type Moves } from "./move-rules";

export interface Answer {
  readonly head: string;
  readonly body: string;
  /** Left out on narrow screens. */
  readonly extra: string;
  readonly showContract: boolean;
  readonly showRefusedTx: boolean;
}

export interface NotePart {
  readonly text: string;
  /** Left out on narrow screens. */
  readonly wide?: boolean;
}

export interface Scene {
  readonly phase: Phase;
  /** Null leaves the page headline in place. */
  readonly voice: { readonly title: string; readonly detail: string } | null;
  /** What the line itself says, in parts. */
  readonly note: readonly NotePart[];
  /** Dollars standing on the floor, and whether they follow the pointer without easing. */
  readonly money: number;
  readonly live: boolean;
  readonly yours: boolean;
  readonly ghost: number | null;
  /** The ask is with the contract, so it stands on the line at a readable size, even one cent over. */
  readonly ghostStands: boolean;
  readonly refused: boolean;
  readonly loss: { readonly amount: number; readonly brake: number } | null;
  readonly empty: string | null;
  /** Set while the visitor is invited to drag. */
  readonly room: string | null;
  readonly answer: Answer | null;
  readonly status: string;
  readonly statusWhy: string;
  readonly hint: string;
  readonly moves: Moves;
  /** Which move the page suggests next. */
  readonly lead: 0 | 1 | 2 | null;
  readonly trouble: { readonly text: string; readonly retry: string } | null;
  readonly grabbable: boolean;
  readonly sliderValue: number;
  /** For screen readers. It changes only when there is something new to say. */
  readonly spoken: string;
}

const HELD: readonly NotePart[] = [{ text: "Held by a Stellar contract" }];
const FUSE_HINT = "This line burns down if the agent stops checking in.";
const CHECKED = "Checked by the deployed contract on Stellar testnet. Nothing was submitted.";

type Words = Pick<Scene, "voice" | "status" | "statusWhy" | "hint" | "spoken"> &
  Partial<Pick<Scene, "note" | "answer">>;

function askWords(ask: Exclude<Ask, { kind: "none" }>, status: Words, now: number): Words {
  if (ask.kind === "answered") return answerWords(ask, status);
  const over = ask.amount - LIMIT;
  const words: Words = {
    voice: null,
    status: over > 0 ? `${usd(over)} past your line.` : `A ${usd(ask.amount)} trade.`,
    statusWhy: over > 0 ? "" : `${usd(-over)} of room left.`,
    hint: ask.kind === "dragging" && !ask.auto ? "Let go to ask the contract." : "",
    spoken: "",
    ...(over > 0 ? { note: [{ text: `You asked for ${usd(ask.amount)}` }] } : {}),
  };
  if (ask.kind === "dragging") return words;
  return {
    ...words,
    note: [{ text: `Asking the contract\u2026 ${((now - ask.since) / 1000).toFixed(1)} s` }],
    spoken: `Asking the contract for ${usd(ask.amount)}.`,
  };
}

function answerWords(ask: Extract<Ask, { kind: "answered" }>, status: Words): Words {
  const { answer, amount } = ask;
  switch (answer.kind) {
    case "refused": {
      const head = `${usd(amount)} is over your ${usd(LIMIT)} limit.`;
      return {
        ...status,
        note: [
          { text: "Error #7" },
          { text: "OrderTooLarge", wide: true },
          { text: `ledger ${answer.ledger}` },
          { text: `${answer.elapsedMs} ms` },
        ],
        answer: { head, body: CHECKED, extra: "", showContract: true, showRefusedTx: true },
        spoken: `Refused. ${head}`,
      };
    }
    case "within-limits": {
      const head = `${usd(amount)} is fine for one trade.`;
      return {
        ...status,
        note: [
          { text: "Size check passed" },
          { text: `ledger ${answer.ledger}`, wide: true },
          { text: `${answer.elapsedMs} ms` },
        ],
        answer: {
          head,
          body: `The size check asks about one trade on an empty account. ${CHECKED}`,
          extra: "A real trade would also need a signed price.",
          showContract: true,
          showRefusedTx: false,
        },
        spoken: head,
      };
    }
    case "unavailable":
      return {
        ...status,
        note: [{ text: "No answer from testnet" }],
        answer: {
          head: "No verdict this time.",
          body: `${answer.reason}. Here is a $50 trade that was submitted and refused earlier.`,
          extra: "",
          showContract: false,
          showRefusedTx: true,
        },
        spoken: `No verdict this time. ${answer.reason}.`,
      };
  }
}

function fall(state: StageState): string {
  const { price } = onStage(state).frame;
  if (!price || !state.priceBeforeCrash) return "";
  const percent = (price / state.priceBeforeCrash - 1) * 100;
  return `XLM ${percent < 0 ? "\u2212" : "+"}${Math.abs(percent).toFixed(1)}%`;
}

function storyWords(state: StageState, act: Act | null, now: number): Words {
  const { phase, frame } = onStage(state);
  const inMarket = frame.held > 0;
  const acted = { status: act?.did ?? "", statusWhy: act?.why ?? "" };

  switch (phase) {
    case "waiting": {
      const status = state.mandate ? "The agent is reading the price." : "The agent is starting up.";
      return {
        voice: null,
        ...(state.traded && act?.trade ? acted : { status, statusWhy: "" }),
        hint: state.mandate ? FUSE_HINT : "",
        spoken: state.traded ? "Between trades. The agent is waiting for its next one." : "",
      };
    }
    case "trading": {
      const room = `${shortUsd(frame.held)} in the market. ${shortUsd(LIMIT - frame.held)} of room left.`;
      return {
        voice: null,
        ...(act?.trade ? acted : { status: room, statusWhy: "" }),
        hint: FUSE_HINT,
        spoken: room,
      };
    }
    case "falling":
      return {
        voice: { title: "The market is falling.", detail: `The agent brakes at a ${usd(frame.brake)} loss.` },
        status: `${usd(frame.held)} still in the market.`,
        statusWhy: "",
        hint: fall(state),
        spoken: "The market is falling.",
      };
    case "closing-only":
      return {
        voice: {
          title: "Closing only.",
          detail: "The agent hit its own brake. It can sell what it holds, and it can\u2019t open anything new.",
        },
        ...acted,
        hint: fall(state),
        spoken: "Closing only. The agent hit its own brake.",
      };
    case "locked": {
      const braked = frame.loss > frame.brake;
      const detail = braked
        ? `It lost ${usd(frame.loss)}. The brake was set at ${usd(frame.brake)}, and fast markets can overshoot it.`
        : "You locked it. It can\u2019t open or sell anything until you let it trade again.";
      return {
        voice: { title: "Locked. Only you can restart it.", detail },
        status: inMarket ? `${usd(frame.held)} still in the market.` : "Nothing in the market.",
        statusWhy: `${usd(frame.equity)} left.`,
        hint: FUSE_HINT,
        spoken: `Locked. Only you can restart it. ${detail}`,
      };
    }
    case "silent": {
      const silent = Math.floor(secondsSilent(state, now));
      return {
        voice: {
          title: `No check\u2060-\u2060in for ${silent}\u00a0s.`,
          detail: "The agent is dead. After about a minute of silence, the contract lets anyone close the account.",
        },
        ...deadStatus(frame.held, frame.equity),
        hint: "",
        spoken: "No check-in. The agent is dead.",
      };
    }
    case "claimable": {
      const title = "Anyone can close it now.";
      const detail = `Whoever does it gets a ${usd(frame.fee)} thank-you fee. The rest can only go to you.`;
      return { voice: { title, detail }, ...deadStatus(frame.held, frame.equity), hint: "", spoken: `${title} ${detail}` };
    }
    case "closed": {
      const detail = state.payout
        ? `${usd(state.payout.returned)} back to you. ${usd(state.payout.fee)} thank-you fee to whoever closed it.`
        : "What was left came back to you, less the thank-you fee.";
      return {
        voice: { title: "Back to you.", detail },
        status: "The account is closed.",
        statusWhy: "",
        hint: "",
        spoken: `Back to you. ${detail}`,
      };
    }
  }
}

function deadStatus(held: number, equity: number): Pick<Scene, "status" | "statusWhy"> {
  return held > 0
    ? { status: `${usd(held)} still in the market with no agent.`, statusWhy: "" }
    : { status: `${usd(equity)} left in the account.`, statusWhy: "" };
}

function moneyOnFloor(state: StageState): number {
  const { phase, frame } = onStage(state);
  if (state.ask.kind === "dragging" || state.ask.kind === "asking") return Math.min(LIMIT, state.ask.amount);
  if (phase === "closed") return state.payout?.returned ?? frame.equity;
  if (phase === "silent" || phase === "claimable") return frame.held > 0 ? frame.held : frame.equity;
  return frame.held;
}

const TROUBLE = {
  agent: { text: "The practice agent did not start.", retry: "Try again" },
  price: { text: "No live XLM price right now, so the agent is not trading.", retry: "Try again" },
} as const;

/** The latest act that had happened by the moment on stage. */
function actOnStage(state: StageState, acts: readonly Act[]): Act | null {
  const { at } = onStage(state).frame;
  return acts.findLast((act) => act.at <= at) ?? null;
}

export function sceneOf(state: StageState, acts: readonly Act[], now: number): Scene {
  const { phase, frame } = onStage(state);
  const { ask } = state;
  const asked = ask.kind === "dragging" || ask.kind === "asking";
  const story = storyWords(state, actOnStage(state, acts), now);
  const words = ask.kind === "none" ? story : askWords(ask, story, now);
  const trouble = phase === "waiting" && state.trouble ? TROUBLE[state.trouble] : null;
  const falling = phase === "falling" || phase === "closing-only" || (phase === "locked" && frame.loss > frame.brake);
  const money = moneyOnFloor(state);

  return {
    phase,
    note: HELD,
    answer: null,
    ...words,
    ...movesFor(state, now),
    money,
    live: asked,
    yours: phase === "closed",
    ghost: asked && ask.amount > LIMIT ? ask.amount : null,
    ghostStands: ask.kind === "asking",
    refused: ask.kind === "answered" && ask.answer.kind === "refused",
    loss: falling ? { amount: frame.loss, brake: frame.brake } : null,
    empty: phase === "waiting" && !asked ? (state.traded ? "Waiting for its next trade" : "Waiting for its first trade") : null,
    status: trouble?.text ?? words.status,
    statusWhy: trouble ? "You can still ask the contract." : words.statusWhy,
    room: phase === "trading" && ask.kind === "none" ? `${shortUsd(LIMIT - frame.held)} of room left` : null,
    trouble,
    grabbable: canAsk(state) && ask.kind !== "asking" && !(ask.kind === "dragging" && ask.auto),
    sliderValue: ask.kind === "dragging" ? ask.amount : Math.max(1, frame.held),
    spoken: trouble && ask.kind === "none" ? trouble.text : words.spoken,
  };
}
