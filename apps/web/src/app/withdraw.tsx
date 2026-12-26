import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { MoveVerticalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { shortAddress } from "@/lib/wire";
import { usd } from "@/stage/money";
import type { Account } from "./account";
import { useCurrent, useOwner } from "./context";
import { measure, onPhone, useDrawing } from "./figures";
import { Frame, LineLabels } from "./frame";
import { AmountInput, Failure, GoButton, RouteLink } from "./parts";
import { go } from "./route";
import { cents, readAmount } from "./rules";
import { heldBy } from "./setup/held-by";
import { cashIn, choiceOf, offer, type Choice, type Taking } from "./taking";

const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5, End: Infinity, Home: -Infinity,
};
/** The price moves the total while the owner decides, so this near to it is the same thing. */
const CLOSE = 0.3;
const KNOB = 44;
const HANDLE_WIDTH = 64;
const MIN_FIGURE = 22;
const TAG_ROOM = 60;

export function Withdraw() {
  const { store, view, live } = useOwner();
  const newest = useCurrent();
  const { state, busy, waiting } = view;
  // The account empties step by step while it closes. The page keeps showing what the owner agreed to.
  const agreed = useRef(newest);
  if (busy !== "take" && newest.status !== "closed") agreed.current = newest;
  const current = agreed.current;
  const { free, limit, row } = current;
  const cash = cashIn(current);
  const { loan } = row.lending;
  const finishing = row.lifecycle === "Killed";
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const taking = offer(current, chosen);
  const { amount, all } = taking;
  const running = busy === "take";
  const wallet = state?.owner ? shortAddress(state.owner.address) : "yours";

  const take = async () => {
    setConfirming(false);
    if (await (all ? store.takeAll() : store.take(amount))) go("withdraw/done");
  };
  const typedAmount = typed === null ? amount : readAmount(typed);
  const problem =
    typedAmount === null ? "Type an amount, like 5 or 12.50."
      : typedAmount > cash + CLOSE ? `There is ${usd(cash)} in the account.`
        : !all && typedAmount > free + 0.004
          ? `${usd(free)} can leave while the ${current.inMarket > 0 ? "trade is open" : "rest is lent out"}. Take that${loan ? "" : ", or all of it"}.`
          : null;

  return (
    <>
      <Frame
        title="Take money out."
        sub={<p>You have {usd(cash)}{loan && ", besides the loan"}. It can only go to your wallet, <span className="whitespace-nowrap">{wallet}</span>.</p>}
        band={<LineLabels limit={limit} right={heldBy(live)} />}
        {...useSplit(current, taking, (next) => { setTyped(null); setChosen(next); })}
        side={
          <>
            {!finishing && (
              <AmountInput
                id="amount"
                label="Drag, or type an amount"
                value={typed ?? usd(amount).slice(1)}
                error={problem}
                disabled={running}
                onChange={(text) => {
                  setTyped(text);
                  const next = readAmount(text);
                  if (next !== null) setChosen(choiceOf(next, current));
                }}
                onBlur={() => { if (!problem) setTyped(null); }}
              >
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="sm"
                    variant={all ? "default" : "secondary"}
                    aria-pressed={all}
                    disabled={running}
                    onClick={() => { setTyped(null); setChosen("all"); }}
                  >
                    All
                  </InputGroupButton>
                </InputGroupAddon>
              </AmountInput>
            )}
            {!problem && (
              <p>
                <b className="font-[680]">{taking.lead}</b> {taking.body}
              </p>
            )}
            {current.lent > 0 && !all && <RouteLink to="loan">See what is lent out</RouteLink>}
            {taking.loan === "open" && <RouteLink to="loan">Repay the loan first</RouteLink>}
            <Failure view={view} tasks={["take"]} />
          </>
        }
        caption={
          <p>
            <b className="font-[680]">You get {all && (current.inMarket > 0 || loan) ? "about " : ""}{usd(amount)}.</b>{" "}
            {all ? "The account closes." : `${usd(cents(cash - amount))} stays with the agent.`}
          </p>
        }
        actions={
          <>
            <GoButton
              disabled={(amount <= 0 && !finishing) || problem !== null || busy !== null}
              running={running}
              onClick={() => setConfirming(true)}
            >
              {running ? (waiting ?? "Sending it") : finishing ? "Finish taking it out" : amount > 0 ? `Take out ${usd(amount)}` : "Pick an amount"}
            </GoButton>
            {!running && <RouteLink to="home">Cancel</RouteLink>}
          </>
        }
      />
      <Sheet open={confirming} onOpenChange={setConfirming}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{all ? "Take it all out?" : `Take out ${usd(amount)}?`}</SheetTitle>
            <SheetDescription>To your wallet, {wallet}.</SheetDescription>
          </SheetHeader>
          {taking.confirm.map((line) => <p key={line} className="text-pretty">{line}</p>)}
          <SheetFooter>
            <GoButton onClick={() => void take()}>
              {state?.owner?.kind === "wallet" ? "Confirm in your wallet" : `Take out ${usd(amount)}`}
            </GoButton>
            <SheetClose render={<Button variant="link" size="inline" className="my-0" />}>Go back</SheetClose>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** The field, split between what stays above and what is yours below. Dragging moves the split. */
function useSplit(account: Account, { amount, all, loan }: Taking, onChoice: (choice: Choice) => void) {
  const { free } = account;
  const cash = cashIn(account);
  const every = account.row.lending.loan ? free : "all";
  const field = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  const [stays, yours] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const [staysTag, yoursTag] = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)];
  const knob = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ readonly y: number; readonly amount: number } | null>(null);
  const perDollar = () => field.current!.clientHeight / Math.max(cash, 1);

  useDrawing(({ now, tweens, draw }) => {
    const { left, height, full } = measure(field.current!);
    const target = drag.current ? tweens.snap("taking", amount) : tweens.to("taking", amount, 180, now);
    const mine = Math.min(height, target * perDollar());
    const rest = height - mine;
    const pad = onPhone() ? 9 : 14;
    const width = full - left - HANDLE_WIDTH;
    const room = (space: number) => (space - pad * 2 > MIN_FIGURE ? space - pad * 2 : 0);
    draw(stays.current, usd(cash - amount), { x: left, y: rest - pad + 4, width, height: room(rest) && room(rest) + 4 });
    draw(yours.current, usd(amount), { x: left, y: height - pad, width, height: room(mine) });
    ink.current!.style.height = `${mine}px`;
    staysTag.current!.style.opacity = rest > TAG_ROOM ? "1" : "0";
    yoursTag.current!.style.opacity = mine > TAG_ROOM ? "1" : "0";
    knob.current!.style.top = `${Math.min(height - KNOB, Math.max(0, rest - KNOB / 2))}px`;
  });

  /** Between what is free and everything there is nothing to pick, so a drag snaps to the nearer one. */
  const set = (next: number) => {
    if (next >= cash - CLOSE || next > (free + cash) / 2) onChoice(every);
    else onChoice(Math.max(0, Math.min(free, Math.round(next * 2) / 2)));
  };
  const stop = () => { drag.current = null; };

  return {
    fieldProps: {
      ref: field,
      className: "frame-grab",
      role: "slider",
      tabIndex: 0,
      "aria-label": "Amount to take out",
      "aria-valuemin": 0,
      "aria-valuemax": cash,
      "aria-valuenow": amount,
      "aria-valuetext": all ? `Everything, ${usd(amount)}` : usd(amount),
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { y: event.clientY, amount };
      },
      onPointerMove: (event: PointerEvent) => {
        if (drag.current) set(drag.current.amount + (drag.current.y - event.clientY) / perDollar());
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onKeyDown: (event: KeyboardEvent) => {
        const step = KEY_STEPS[event.key];
        if (!step) return;
        event.preventDefault();
        if (step > 0) onChoice(amount + step <= free ? cents(amount + step) : amount < free ? free : every);
        else onChoice(all && free < cash ? free : Math.max(0, cents(amount + step)));
      },
    },
    field: (
      <div aria-hidden="true">
        <div ref={ink} className="absolute inset-x-0 bottom-0 bg-foreground" />
        <div ref={stays} className="figure" />
        <div ref={yours} className="figure text-background" />
        <span ref={knob} className="frame-knob">
          <MoveVerticalIcon strokeWidth={3} />
        </span>
        <span ref={staysTag} className="frame-tag top-3 md:top-4">{loan ? "Loan" : "Stays"}</span>
        <span ref={yoursTag} className="frame-tag bottom-3 text-background md:bottom-4">Yours</span>
      </div>
    ),
  };
}
