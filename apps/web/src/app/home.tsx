import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { price18ToNumber, type ContractId } from "@/lib/wire";
import { shortUsd, usd, xlmPrice } from "@/stage/money";
import { accountCaption, homeTitle, isEmpty, lastWords, nameOf, resultWords } from "./account-words";
import { MOST_ON_HOME, type Account } from "./account";
import { useCurrent, useOwner } from "./context";
import { heightAgainst, measure, onPhone, useDrawing } from "./figures";
import { Frame, LineLabels } from "./frame";
import { fuseLeft, nextCheckIn } from "./fuse";
import { LoanLine, OwedLine } from "./loan/loan-line";
import { loanTitle, xlm } from "./loan/loan-words";
import { ActionBar, Choice, Failure, GoButton, RouteLink } from "./parts";
import { go } from "./route";
import { StopSheet } from "./stop-sheet";
import { cannotPractise } from "./strategy-words";
import { YourAgents } from "./your-agents";

const CHOSEN_SHARE = 0.54;

/** Where each agent stands along the floor. The chosen one gets the most room. */
function columns(accounts: readonly Account[], current: Account, width: number): readonly { x: number; w: number }[] {
  if (accounts.length < 2) return [{ x: 0, w: width }];
  const gap = onPhone() ? 14 : 28;
  const rest = (width * (1 - CHOSEN_SHARE) - gap * (accounts.length - 1)) / (accounts.length - 1);
  let x = 0;
  return accounts.map(({ id }) => {
    const w = id === current.id ? width * CHOSEN_SHARE : rest;
    const column = { x, w };
    x += w + gap;
    return column;
  });
}

export function Home() {
  const { store, view } = useOwner();
  const { open, current } = view.accounts;
  // The owner was reading about a closed agent, and is now back with the ones that work.
  const looksBack = open.length > 0 && current?.status === "closed";
  useEffect(() => {
    if (looksBack) store.showOpen();
  }, [looksBack, store]);
  if (looksBack) return null;
  return open.length > 0 ? <OpenHome /> : <ClosedHome />;
}

const sentences = (lines: readonly string[]) => lines.map((line) => <span key={line} className="block">{line} </span>);

function ClosedHome() {
  const { view } = useOwner();
  const current = useCurrent();
  const { loan } = current.row.lending;
  return (
    <Frame
      title={sentences(homeTitle(view.accounts))}
      sub={<p>{loan ? loanTitle(loan, view.state?.feed ?? null) : resultWords([])}</p>}
      band={<LineLabels limit={current.limit} />}
      field={<p className="frame-still">{loan ? "Only the loan is left" : "Nothing left in it"}</p>}
      floor={<i className="inset-x-0" style={{ "--fuse": 0 } as React.CSSProperties} />}
      side={
        <>
          <LastThing />
          <RouteLink to="history">See everything it did</RouteLink>
        </>
      }
      caption={
        <p className="font-[680]">
          {loan
            ? `Its cash could not repay all of the loan. Repay the rest, and the ${xlm(loan.collateralAmount)} behind it comes back to you.`
            : "An account closes for good. A new agent gets a new one."}
        </p>
      }
      actions={
        loan ? (
          <>
            <GoButton onClick={() => go("loan")}>Repay the loan</GoButton>
            <RouteLink to="setup">Set up a new agent</RouteLink>
          </>
        ) : (
          <GoButton onClick={() => go("setup")}>Set up a new agent</GoButton>
        )
      }
    />
  );
}

function OpenHome() {
  const { store, view, live } = useOwner();
  const current = useCurrent();
  const [stopping, setStopping] = useState(false);
  const { shown, open, owing } = view.accounts;
  const many = shown.length > 1;
  const { state, busy, options } = view;

  // An agent that needs a decision takes over the page, unless there are others to look at.
  useEffect(() => {
    if (current.needsYou && open.length === 1) go("attention", { replace: true });
  }, [current.needsYou, open.length]);

  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const reading = view.log.acts.length === 0 && (live || !cannotPractise(current.row.strategyKind));

  useDrawing(({ now, tweens, draw, calm }) => {
    const { left, width, height } = measure(field.current!);
    const full = root.current!.clientWidth;
    const cols = columns(shown, current, width);
    shown.forEach((account, i) => {
      const nodes = root.current!.querySelectorAll<HTMLElement>(`[data-agent="${account.id}"]`);
      const part = (name: string) => [...nodes].find((node) => node.dataset.part === name);
      const chosen = account.id === current.id;
      const x = tweens.to(`x-${account.id}`, cols[i]!.x, 420, now) + left;
      const w = tweens.to(`w-${account.id}`, cols[i]!.w, 420, now);
      const money = tweens.to(`money-${account.id}`, account.inMarket, 620, now);
      const tall = heightAgainst(money, account.limit, height);
      const text = many && (!chosen || w / Math.max(1, tall) < 1.1) ? shortUsd(Math.round(money)) : usd(money);
      draw(part("figure"), text, { x, y: height + 2, width: w, height: tall > 0 ? tall + 2 : 0 });
      place(part("limit"), x);
      place(part("still"), x);
      place(part("name"), x - left, w);
      place(part("pick"), x - 6, w + 12);
      place(part("floor"), many ? x : 0, many ? w : full);
      part("floor")?.style.setProperty("--fuse", String(calm && account.status === "trading" ? 1 : fuseLeft(account, state?.clockSpeed ?? 1, now)));
    });
  });

  const stopped = current.status === "stopped";
  return (
    <>
      <Frame
        ref={root}
        over={shown.some(({ room }) => room < 0)}
        title={sentences(homeTitle(view.accounts))}
        sub={<p>{resultWords(open)}</p>}
        band={
          <>
            {shown.map((account) => (
              <span key={account.id} data-agent={account.id} data-part="limit" className="tabular-nums">
                {many && account.id !== current.id ? shortUsd(account.limit) : `Your limit ${usd(account.limit)}`}
              </span>
            ))}
            <span className={cn("right-gutter", many && "max-md:hidden")}>
              <Button variant="link" size="inline" onClick={() => go("change")}>
                {many ? "Move this line" : "Move the line"}
              </Button>
            </span>
          </>
        }
        fieldProps={{ ref: field }}
        field={
          <>
            {shown.map((account) => (
              <div key={account.id} aria-hidden="true">
                <div
                  className={cn("figure", account.id !== current.id && "text-muted-foreground")}
                  data-agent={account.id}
                  data-part="figure"
                />
                {account.inMarket === 0 && (
                  <span className="frame-still" data-agent={account.id} data-part="still">
                    {account.status === "trading" ? (reading && account.id === current.id ? "Reading the market" : "Waiting") : ""}
                  </span>
                )}
              </div>
            ))}
            {many && (
              <ToggleGroup
                variant="area"
                size="area"
                aria-label="Your agents"
                value={[current.id]}
                onValueChange={([id]) => {
                  if (id) store.choose(id as ContractId);
                }}
              >
                {shown.map((account) => (
                  <ToggleGroupItem
                    key={account.id}
                    value={account.id}
                    data-agent={account.id}
                    data-part="pick"
                    aria-label={`${nameOf(account, options)}. ${usd(account.inMarket)} in the market, limit ${usd(account.limit)}.`}
                  />
                ))}
              </ToggleGroup>
            )}
          </>
        }
        floor={shown.map((account) => <i key={account.id} data-agent={account.id} data-part="floor" />)}
        names={
          many &&
          shown.map((account) => (
            <span
              key={account.id}
              data-agent={account.id}
              data-part="name"
              className={account.id === current.id ? "font-[680]" : "text-muted-foreground"}
            >
              {nameOf(account, options)}
            </span>
          ))
        }
        side={
          <>
            <LastThing />
            <span className="flex flex-wrap gap-x-6">
              <RouteLink to="history">See everything it did</RouteLink>
              <span className="md:hidden">
                <RouteLink to="add">Add money</RouteLink>
              </span>
              {many && (
                <span className="md:hidden">
                  <RouteLink to="change">Move its line</RouteLink>
                </span>
              )}
            </span>
          </>
        }
        caption={
          <>
            <p className="font-[680]">{accountCaption(current)}</p>
            <CheckIn account={current} live={live} speed={state?.clockSpeed ?? 1} />
          </>
        }
        actions={
          <ActionBar>
            {isEmpty(current) ? (
              <Choice lead onClick={() => go("add")}>Put money in</Choice>
            ) : current.needsYou ? (
              <Choice lead onClick={() => go("attention")}>See what it needs</Choice>
            ) : stopped ? (
              <Choice lead disabled={busy !== null} running={busy === "again"} onClick={() => void store.again()}>
                Start it again
              </Choice>
            ) : null}
            {!isEmpty(current) && (
              <Choice lead={!stopped && !current.needsYou} onClick={() => go("withdraw")}>
                Take money out
              </Choice>
            )}
            {!stopped && !current.needsYou && (
              <Choice disabled={busy !== null} running={busy === "stop"} onClick={() => setStopping(true)}>
                Stop it
              </Choice>
            )}
          </ActionBar>
        }
        extra={
          <span className="flex flex-wrap gap-x-7 max-md:hidden">
            <RouteLink to="add">Add money</RouteLink>
            {open.length < MOST_ON_HOME && <RouteLink to="setup">Set up another agent</RouteLink>}
          </span>
        }
        below={
          <>
            <div className="mx-gutter mt-6 empty:hidden">
              <Failure view={view} tasks={["stop", "again"]} />
            </div>
            {shown.length < open.length && (
              <div className="mx-gutter mt-8 max-w-(--side)">
                <YourAgents onShow={() => scrollTo(0, 0)} />
              </div>
            )}
            {live && <LoanLine account={current} />}
            {owing.length > 0 && (
              <div className="mx-gutter mt-8 flex flex-col gap-3">
                {owing.map((account) => <OwedLine key={account.id} account={account} />)}
              </div>
            )}
          </>
        }
      />
      <StopSheet account={current} open={stopping} onOpenChange={setStopping} />
    </>
  );
}

function place(node: HTMLElement | undefined, left: number, width?: number): void {
  if (!node) return;
  node.style.left = `${left}px`;
  if (width !== undefined) node.style.width = `${width}px`;
}

function LastThing() {
  const { view, live } = useOwner();
  const current = useCurrent();
  const { state, log, options } = view;
  const words = lastWords(current, log, state?.txs ?? [], state?.now ?? 0, state?.clockSpeed ?? 1, options, live);
  const { feed } = state!;
  return (
    <>
      <p className="text-note text-muted-foreground">{words.when}</p>
      <p>
        <b className={words.refused ? "font-[680] text-line" : "font-[680]"}>{words.title}</b> {words.detail}
      </p>
      {current.inMarket > 0 && feed && (
        <p className="tabular-nums">XLM is at {xlmPrice(price18ToNumber(feed.price))} now.</p>
      )}
    </>
  );
}

function CheckIn({ account, live, speed }: { readonly account: Account; readonly live: boolean; readonly speed: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => tick((n) => n + 1), 1_000);
    return () => clearInterval(timer);
  }, [live]);
  if (!account.row.agentRunning || !account.row.heartbeat.sending) return null;
  return (
    <p className="text-muted-foreground tabular-nums">
      {live
        ? nextCheckIn(account, performance.now())
        : `Checks in every ${account.checkInEvery} s${speed > 1 ? `, on a clock ${speed}x as fast` : ""}.`}
    </p>
  );
}
