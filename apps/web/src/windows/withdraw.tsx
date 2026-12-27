import { useEffect, useRef, useState } from "react";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import type { Payout } from "@/app/owner-view";
import { go } from "@/app/route";
import { cents, readAmount } from "@/app/rules";
import { cashIn, choiceOf, dealOf, offer, whyOff, type Choice, type Deal } from "@/app/taking";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/lib/money";
import { shortAddress } from "@/lib/units";
import { Failure } from "@/terminal/failure";
import { TxLink } from "@/terminal/links";
import { useTerminal } from "@/terminal/terminal-context";
import { AmountField } from "./amount-field";

/** The price moves the total while the owner decides, so this near to it is the same thing. */
const CLOSE = 0.3;
/** A second click of a double click lands within this, and must not say yes for the owner. */
const DOUBLE_CLICK_MS = 700;

/** Take money out, agree to it, and see what really arrived. */
export function Withdraw({ newest }: { readonly newest: Account }) {
  const { store, view } = useOwner();
  const { show } = useTerminal();
  const { state, busy, waiting } = view;
  const running = busy === "take";
  // The account empties step by step while it closes. The window keeps showing what the owner agreed to.
  const held = useRef(newest);
  if (!running && newest.status !== "closed") held.current = newest;
  const current = held.current;
  // The suggestion is made once. An agent that brakes or buys meanwhile must not turn a part into everything.
  const [chosen, setChosen] = useState<Choice>(() => dealOf(newest, null).choice);
  const [typed, setTyped] = useState<string | null>(null);
  /** Set while the owner is asked to agree to it. */
  const [deal, setDeal] = useState<Deal | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [done, setDone] = useState<Payout | null>(null);
  const off = deal && !running ? whyOff(deal, newest) : null;
  useEffect(() => {
    if (!off) return;
    setDeal(null);
    setChanged(off);
  }, [off]);
  if (done) return <Taken payout={done} />;
  if (newest.status === "closed" && !running) return <Closed />;

  const { free, row } = current;
  const cash = cashIn(current);
  const { loan } = row.lending;
  const finishing = row.lifecycle === "Killed";
  const taking = offer(current, deal?.choice ?? chosen);
  const { amount, all } = taking;
  const wallet = state?.owner ? shortAddress(state.owner.address) : "yours";
  const about = all && (current.inMarket > 0 || loan) ? "about " : "";

  const pick = (choice: Choice) => {
    setChosen(choice);
    setChanged(null);
  };
  const take = async (agreed: Deal) => {
    if (await store.take(agreed)) setDone(store.getView().payout);
    else setDeal(null);
  };
  const typedAmount = typed === null ? amount : readAmount(typed);
  const problem =
    typedAmount === null ? "Type an amount, like 5 or 12.50."
      : typedAmount > cash + CLOSE ? `There is ${usd(cash)} in the account.`
        : !all && typedAmount > free + 0.004
          ? `${usd(free)} can leave while the ${current.inMarket > 0 ? "trade is open" : "rest is lent out"}. Take that${loan ? "" : ", or all of it"}.`
          : null;

  if (deal && !off) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{all ? "Take it all out?" : `Take out ${usd(amount)}?`}</DialogTitle>
          <DialogDescription>To your wallet, {wallet}.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {taking.confirm.map((line) => <li key={line} className="text-pretty">{line}</li>)}
        </ul>
        <DialogFooter>
          {!running && <Button variant="secondary" size="lg" onClick={() => setDeal(null)}>Go back</Button>}
          <Agree running={running} busy={busy !== null} onClick={() => void take(deal)}>
            {running ? (waiting ?? "Sending it") : state?.owner?.kind === "wallet" ? "Confirm in your wallet" : `Take out ${about}${usd(amount)}`}
          </Agree>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Withdraw</DialogTitle>
        <DialogDescription>
          You have {usd(cash)}{loan && ", besides the loan"}. It can only go to your wallet, {wallet}.
        </DialogDescription>
      </DialogHeader>
      {changed && (
        <Alert variant="destructive">
          <AlertTitle>It changed while you were deciding.</AlertTitle>
          <AlertDescription>{changed} Nothing was sent.</AlertDescription>
        </Alert>
      )}
      {!finishing && (
        <FieldGroup>
          <AmountField
            id="withdraw-amount"
            label="Amount"
            value={typed ?? usd(amount).slice(1)}
            problem={problem}
            onChange={(text) => {
              setTyped(text);
              const next = readAmount(text);
              if (next !== null) pick(choiceOf(next, current));
            }}
            onBlur={() => { if (!problem) setTyped(null); }}
          >
            <InputGroupAddon align="inline-end">
              {free > 0 && !loan && (
                <InputGroupButton variant={all ? "ghost" : "secondary"} onClick={() => { setTyped(null); pick(Math.min(10, Math.floor(free))); }}>
                  Part
                </InputGroupButton>
              )}
              <InputGroupButton variant={all ? "default" : "secondary"} aria-pressed={all} onClick={() => { setTyped(null); pick(loan ? free : "all"); }}>
                {loan ? "Most" : "All"}
              </InputGroupButton>
            </InputGroupAddon>
          </AmountField>
        </FieldGroup>
      )}
      <Split cash={cash} yours={amount} all={all} loan={loan !== null} />
      {!problem && (
        <p className="min-h-10 text-pretty">
          <b className="font-bold">{taking.lead}</b> <span className="text-muted-foreground">{taking.body}</span>
        </p>
      )}
      {(taking.loan === "open" || (current.lent > 0 && !all)) && (
        <Button
          variant="link"
          size="inline"
          className="self-start"
          onClick={() => {
            show(null);
            go("contract");
          }}
        >
          {taking.loan === "open" ? "Repay the loan first" : "See what is lent out"}
        </Button>
      )}
      <Failure tasks={["take"]} />
      <DialogFooter>
        <DialogClose render={<Button variant="secondary" size="lg" />}>Cancel</DialogClose>
        <Button size="lg" disabled={(amount <= 0 && !finishing) || problem !== null || busy !== null} onClick={() => { setChanged(null); setDeal(dealOf(current, chosen)); }}>
          {finishing ? "Finish taking it out" : amount > 0 ? `Take out ${about}${usd(amount)}` : "Pick an amount"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Someone else closed it while this window was open. */
function Closed() {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Withdraw</DialogTitle>
        <DialogDescription>This account has closed. What was in it went to your wallet.</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose render={<Button size="lg" />}>Done</DialogClose>
      </DialogFooter>
    </>
  );
}

/** Stands where the last button stood, so it does nothing until a double click is over. */
function Agree({ running, busy, children, onClick }: { readonly running: boolean; readonly busy: boolean; readonly children: React.ReactNode; readonly onClick: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), DOUBLE_CLICK_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Button size="lg" aria-disabled={!ready} disabled={busy} onClick={() => ready && onClick()}>
      {running && <Spinner data-icon="inline-start" />}
      {children}
    </Button>
  );
}

/** What stays with the agent and what comes to the owner. */
function Split({ cash, yours, all, loan }: { readonly cash: number; readonly yours: number; readonly all: boolean; readonly loan: boolean }) {
  const share = cash > 0 ? Math.min(1, yours / cash) : 0;
  return (
    <div>
      <div aria-hidden="true" className="flex h-7.5 gap-0.5">
        <span className="bg-title" style={{ width: `${(1 - share) * 100}%` }} />
        <span className="flex-1 bg-gain" />
      </div>
      <div className="mt-1 flex justify-between gap-4 text-xs text-muted-foreground">
        <span>{all ? (loan ? "The loan is settled first" : "The account closes") : `${usd(cents(cash - yours))} stays`}</span>
        <span className="text-gain">{usd(yours)} is yours</span>
      </div>
    </div>
  );
}

/** The money, in the owner's hands. The number is what really arrived. */
function Taken({ payout: { amount, sold, left, closed, loan, tx } }: { readonly payout: Payout }) {
  const { store, view } = useOwner();
  const { show } = useTerminal();
  const wallet = view.state?.owner ? shortAddress(view.state.owner.address) : "yours";
  return (
    <>
      <DialogHeader>
        <DialogTitle>Back to you</DialogTitle>
        <DialogDescription>It is in your wallet, {wallet}.</DialogDescription>
      </DialogHeader>
      <p className="text-figure text-gain">{usd(amount)}</p>
      <p className="text-pretty">
        {sold && "It sold the open trade first. "}
        {closed ? "The account is closed and the agent has stopped. " : `${usd(left)} stays with the agent, under the same limit.`}
        {loan === "repaid" && "The loan is repaid, and the XLM behind it is in your wallet too."}
        {loan === "open" && "Its loan is still open. The XLM behind it comes back once you repay that."}
      </p>
      <p className="text-muted-foreground"><TxLink tx={tx} /></p>
      <DialogFooter>
        {loan === "open" && (
          <Button size="lg" onClick={() => { show(null); go("contract"); }}>See the loan</Button>
        )}
        <Button
          size="lg"
          variant={loan === "open" ? "secondary" : "default"}
          onClick={() => {
            show(null);
            if (closed && loan !== "open") store.choose(null);
          }}
        >
          Done
        </Button>
      </DialogFooter>
    </>
  );
}
