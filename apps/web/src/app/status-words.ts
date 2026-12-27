import { shortUsd, signedUsd, usd, xlm } from "../lib/money";
import { tokenAmountToNumber } from "../lib/units";
import type { Account } from "./account";
import { isEmpty } from "./account-words";
import { ASKED_LIMIT, TOO_MUCH, type Ask } from "./ask";
import { isCalm, needsOwnerFirst } from "./drills";
import type { Payout } from "./owner-view";
import { cents, LEAST_TO_TRADE } from "./rules";
import { keyOf, STARTING, type Act, type Situation, type Status, type Step } from "./status";
import { cannotPractise, whyNotInPractice } from "./strategy-words";

type Words = Pick<Status, "kind" | "title" | "text"> & Partial<Status>;

export function statusFor(situation: Situation): Status {
  const own = ownStatus(situation);
  const { ask, payout, account, phase, name } = situation;
  if (ask.kind !== "none") return { ...own, evidence: { kind: "limit" }, ...askStatus(ask, situation, own) };
  // The news of a payout stays while the page shows another agent, unless that one has news of its own.
  if (payout?.by === "passer-by" && payout.id !== account?.id && isCalm(phase)) {
    return { ...returned(payout), step: { label: `See ${name}`, act: "seen", key: null }, more: [], tests: false };
  }
  return own;
}

function askStatus(ask: Exclude<Ask, { kind: "none" }>, { account }: Situation, own: Status): Words {
  const asked = shortUsd(ask.amount);
  if (ask.kind === "asking") {
    return {
      kind: "asking", tone: "plain", title: "Asking the contract",
      text: `May an agent open a ${usd(ask.amount)} trade? The contract on Stellar testnet decides.`,
      step: { label: "Checking Stellar", act: null, key: null }, more: [],
    };
  }
  const limit = account?.limit ?? ASKED_LIMIT;
  const yours =
    limit !== ASKED_LIMIT ? ` Your agent has its own limit, ${usd(limit)}.`
      : account && account.inMarket > 0 ? ` Your ${usd(account.inMarket)} trade is unchanged.` : "";
  switch (ask.answer.kind) {
    case "refused":
      return {
        kind: "refused", tone: "line", title: `Contract refused ${asked}`,
        text: `${usd(ask.amount)} is over the ${usd(ASKED_LIMIT)} limit, so nothing was bought.${yours}`,
      };
    case "within-limits":
      return {
        kind: "fine", tone: "gain", title: `Contract allows ${asked}`,
        text: `The size check passed for one trade, and nothing was submitted.${ask.amount === ASKED_LIMIT ? ` ${usd(ASKED_LIMIT + 0.01)} is refused.` : ""}`,
      };
    case "unavailable":
      return {
        kind: "no-answer", tone: "brake", title: "No answer from Stellar",
        text: `${ask.answer.reason}, so there is no verdict.${yours}`,
        step: { label: "Ask again", act: ask.amount === TOO_MUCH ? "break" : "ask-again", key: ask.amount === TOO_MUCH ? "b" : null },
        more: own.more,
      };
  }
}

function ownStatus(situation: Situation): Status {
  const { account, live } = situation;
  const step = (label: string, act: Act): Step => ({ label, act, key: keyOf(act, live) });
  const wait = (label: string): Step => ({ label, act: null, key: null });
  const base = { tone: "plain", evidence: { kind: "limit" }, more: [], tests: true } as const;

  if (!account) return { ...base, ...nobodyYet(situation, step) };
  if (needsOwnerFirst(account)) return { ...base, tone: "brake", tests: false, ...ownerNeeds(account, step) };

  const { phase, clockSpeed } = situation;
  const { brake, silenceAllowed } = account;
  switch (phase) {
    case "starting":
    case "waiting":
    case "trading":
      return { ...base, ...working(account, situation, step, wait) };
    case "falling":
      return {
        ...base, kind: "falling", tone: "brake", title: "The market is falling", evidence: { kind: "brake" }, step: wait("Watch the brake"),
        text: `At a ${usd(brake)} loss the agent sells by itself. A fast fall can overshoot that.`,
      };
    case "closing-only":
      return {
        ...base, kind: "closing-only", tone: "brake", evidence: { kind: "brake" }, step: wait("Watch it lock"),
        ...(account.inMarket > 0
          ? { title: "Brake hit, selling now", text: `The loss went past ${usd(brake)}. The agent can sell now, and it can\u2019t buy.` }
          : { title: "Brake hit, locking now", text: "It sold its trade. Next it locks itself, and only you can restart it." }),
      };
    case "locked":
      return { ...base, tone: "brake", ...locked(account, step) };
    case "silent": {
      const left = Math.max(0, situation.closableIn);
      return {
        ...base, kind: "silent", title: "The agent went silent",
        text: "It stopped checking in. When the time is up, anyone can close the account, and the money goes to you.",
        evidence: { kind: "countdown", left, of: silenceAllowed / clockSpeed },
        ...(live
          ? { step: step("Restart the agent", "restart") }
          : { step: wait(left > 0 ? "Wait for zero" : "Any second now"), more: [step("Restart", "restart")] }),
      };
    }
    case "claimable":
      return {
        ...base, kind: "claimable", title: "Anyone can close now", evidence: { kind: "closing" },
        text: `The agent was silent for ${silenceAllowed} s. Whoever closes the account gets ${usd(account.fee)}, and the rest can only go to you.`,
        ...(live
          ? { step: step("Restart the agent", "restart"), more: [step("Close as passer-by", "close")] }
          : { step: step("Close as passer-by", "close"), more: [step("Restart", "restart")] }),
      };
    case "closed":
      return { ...base, ...closed(account, situation, step) };
  }
}

type MakeStep = (label: string, act: Act) => Step;

function nobodyYet({ live, offline }: Situation, step: MakeStep): Words & Pick<Status, "step"> {
  if (offline) {
    return { kind: "offline", tone: "brake", title: "The agent isn\u2019t answering", text: `${offline} You can still ask the contract.`, step: step("Try again", "retry") };
  }
  if (live) {
    return {
      kind: "no-agent", title: "No agent yet", step: step("Set up an agent", "setup"),
      text: "You pick how it trades and how much it may use. A Stellar contract refuses anything over that.",
    };
  }
  return STARTING;
}

/** It works. The step is the next test, and after those an agent of the visitor's own. */
function working(account: Account, situation: Situation, step: MakeStep, wait: (label: string) => Step): Words & Pick<Status, "step"> {
  const { phase, drills, next, live, theirs, traded, priced, elsewhere } = situation;
  const { limit, worth, row } = account;
  // The public contract on testnet refuses at the same amount, so in practice this is only true of that one.
  const refuses = `${live || limit === ASKED_LIMIT ? "A Stellar contract" : "Its practice contract"} refuses anything over ${usd(limit)}.`;
  const calm = elsewhere ? "Another of your agents needs you." : "Nothing needs you.";
  const whose = theirs || live ? "Your agent" : "An agent";

  const test = next === null || (live && next !== 0) ? null : drills[next];
  const go = !test
    ? theirs || live ? step("See what it did", "journal") : step("Set up your own agent", "setup")
    : test.why === null || test.action === "break" ? step(test.label, test.action) : wait(phase === "waiting" ? "Wait for its next trade" : "One moment");

  if (phase === "trading") {
    return { kind: "trading", title: "Trading within limit", text: `${whose} is trading for you. ${refuses} ${calm}`, step: go };
  }
  if (!live && cannotPractise(row.strategyKind)) {
    return {
      kind: "cannot-trade", tone: "brake", title: "It can\u2019t trade in practice",
      text: `${whyNotInPractice(row.strategyKind)} It checks in and waits.`, step: step("Pick another strategy", "setup"),
    };
  }
  if (worth < LEAST_TO_TRADE && account.inMarket === 0) {
    return {
      kind: "too-little", tone: "brake", title: "Too little to trade with", step: step("Add money", "add"),
      text: `The agent needs about ${usd(LEAST_TO_TRADE)} for one trade, and has ${usd(worth)}.`,
    };
  }
  if (!priced) {
    return {
      kind: "no-price", tone: "brake", title: "No XLM price right now", step: go,
      text: "The agent can\u2019t trade without one. It keeps asking, and goes on by itself.",
    };
  }
  return {
    kind: "waiting", title: traded ? "Between trades" : "Waiting to trade", step: go,
    text: `${whose} is watching the price. ${refuses} ${calm}`,
  };
}

function locked(account: Account, step: MakeStep): Words & Pick<Status, "step"> {
  const { status, inMarket, worth, lost, brake } = account;
  if (isEmpty(account)) {
    return {
      kind: "empty", title: "No money in the account", text: "The agent can\u2019t trade until you add some.", step: step("Add money", "add"),
      evidence: { kind: "receipt", lines: [["In the account", usd(worth)], ["One trade needs about", usd(LEAST_TO_TRADE)]], total: null },
    };
  }
  if (status === "stopped") {
    return {
      kind: "stopped", tone: "plain", title: "You stopped the agent", step: step("Start the agent", "restart"),
      text: inMarket > 0
        ? `Its ${usd(inMarket)} trade is still open, and can gain or lose. The agent can\u2019t sell it until you start it again.`
        : `Your ${usd(worth)} stays in the account. The agent can\u2019t trade until you start it again.`,
    };
  }
  return {
    kind: "locked", title: "Agent locked", evidence: { kind: "brake" }, step: step("Restart the agent", "restart"),
    text: lost > brake
      ? `It sold after losing ${usd(lost)} with fees, and locked itself. Only you can restart it.`
      : "It hit its own brake and locked itself. Only you can restart it.",
  };
}

function returned({ amount, fee, loan }: Payout): Words & Pick<Status, "tone" | "evidence"> {
  return {
    kind: "returned", tone: "gain", title: `${usd(amount)} came back to you`,
    text: `A passer-by closed the account for a ${usd(fee)} fee. Everything else could only go to your wallet.`,
    evidence: {
      kind: "receipt",
      lines: [...(loan === null ? [["Account before closing", usd(cents(amount + fee))] as const] : []), ["Paid to the passer-by", signedUsd(-fee)]],
      total: { name: "Paid to your wallet", amount: usd(amount), tone: "gain" },
    },
  };
}

function closed(account: Account, { live, theirs, payout }: Situation, step: MakeStep): Words & Pick<Status, "step"> {
  const { loan } = account.row.lending;
  if (loan) {
    return {
      kind: "owes", tone: "brake", title: "The loan is still open", step: step("Repay the loan", "loan"),
      text: "This account is closed, but its loan isn\u2019t repaid. Repay it to get your XLM back.",
      evidence: {
        kind: "receipt", lines: [["XLM held for the loan", xlm(loan.collateralAmount)]],
        total: { name: "You owe", amount: usd(tokenAmountToNumber(loan.debt)), tone: "brake" },
      },
    };
  }
  const again = live || theirs ? step("Set up a new agent", "setup") : step("Start over", "start");
  const mine = payout?.id === account.id ? payout : null;
  if (mine?.by === "passer-by") return { ...returned(mine), step: again };
  return {
    kind: "closed", step: again,
    ...(mine
      ? { tone: "gain", title: `${usd(mine.amount)} came back to you`, text: "You closed the account, and the agent has stopped for good." }
      : { title: "This account is closed", text: "What was left went back to your wallet. The agent has stopped for good." }),
    evidence: {
      kind: "receipt",
      lines: [["In the account", usd(0)], [`Result since ${account.since}`, signedUsd(account.result)]],
      total: mine && { name: "Paid to your wallet", amount: usd(mine.amount), tone: "gain" },
    },
  };
}

function ownerNeeds(account: Account, step: MakeStep): Words & Pick<Status, "step"> {
  const { status, inMarket, worth, row } = account;
  const out = step("Take the money out", "withdraw");
  const rules = step("Change the rules", "rules");
  const alone = inMarket > 0 ? `${usd(inMarket)} of it is in the market with nobody watching.` : "None of it is in the market.";
  switch (status) {
    case "expired":
      return {
        kind: "expired", title: "Its time is up", evidence: { kind: "closing" }, step: step("Give it 30 more days", "restart"), more: [rules, out],
        text: `The rules you set have ended, so it can\u2019t trade, and anyone can close the account.${inMarket > 0 ? ` Its ${usd(inMarket)} trade is still open.` : ""}`,
      };
    case "paused":
      return {
        kind: "paused", title: "The price went missing", step: step("Let it trade again", "restart"), more: [rules, out],
        text: `The price stopped updating, so it paused itself. ${inMarket > 0 ? `Its ${usd(inMarket)} trade can\u2019t be sold until you let it go on.` : "Only you can let it go on."}`,
      };
    case "error":
      return {
        kind: "error", title: "The agent hit an error", step: step("Start it again", "restart"), more: [out],
        text: `It has stopped. Your ${usd(worth)} is still in the account. ${alone}`,
        evidence: { kind: "quote", text: (row.agentError ?? "It gave no reason.").slice(0, 200) },
      };
    case "ended":
      return {
        kind: "ending", title: "One step left to close", step: step("Finish taking it out", "withdraw"),
        text: "You closed the agent, but the money isn\u2019t out yet. One more step sends everything to you.",
        evidence: { kind: "closing" },
      };
    default:
      return {
        kind: "guarding", title: "It can only sell now", step: step("Let it trade again", "restart"), more: [rules, out],
        text: `It hit its brake, and kept its ${usd(inMarket)} bet to protect your loan. It can\u2019t add to that until you let it.`,
      };
  }
}
