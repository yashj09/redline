import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import type { TxRecord } from "@/lib/wire";
import { resultWords } from "../account-words";
import { useCurrent, useOwner } from "../context";
import { Frame, LineLabels } from "../frame";
import { Failure, GoButton } from "../parts";
import { go } from "../route";
import { DayAsks, DayFigure, RefusedMarks } from "./day-figure";
import { EntryLine } from "./entry-line";
import { historyOf, madeWords, type Day } from "./history";
import { clockTime, dayName } from "./history-words";

const FIRST_LINES = 12;
/** Refusals further down the day that are shown anyway. */
const PINNED_REFUSALS = 3;

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

function refusedWords(refused: number): string {
  if (refused === 0) return "Nothing was refused.";
  if (refused > 2) return `It was refused ${refused} times.`;
  return refused === 1 ? "It was refused once." : "It was refused twice.";
}

/** Everything the agent did, one plain line each. */
export function History() {
  const { view, live } = useOwner();
  const current = useCurrent();
  const { state, log } = view;
  const now = state?.now ?? 0;
  const txs = useMemo(() => state?.txs.filter(({ mandateId }) => mandateId === current.id) ?? [], [state?.txs, current.id]);
  const days = historyOf(log, txs, now);
  const [today, ...earlier] = days;

  if (!today) {
    return (
      <Frame
        kind="history"
        title="It hasn’t done anything yet."
        sub={<p>Every decision it makes shows up here.</p>}
        band={<LineLabels limit={current.limit} />}
        field={
          <Empty variant="floor">
            <EmptyHeader>
              <EmptyTitle>No trades</EmptyTitle>
            </EmptyHeader>
          </Empty>
        }
        actions={<GoButton onClick={() => go("home")}>Back to home</GoButton>}
      />
    );
  }

  const name = dayName(today.to, now);
  const fast = (state?.clockSpeed ?? 1) > 1;
  return (
    <Frame
      kind="history"
      wide
      title={`What it did ${name === "Today" || name === "Yesterday" ? name.toLowerCase() : `on ${name}`}.`}
      sub={
        <p className="max-md:max-w-[56%]">
          {resultWords([current])} {refusedWords(today.refused.length)}
        </p>
      }
      above={<DayAsks key={today.key} day={today} />}
      band={
        <>
          <LineLabels limit={current.limit} />
          <RefusedMarks day={today} />
        </>
      }
      field={<DayFigure key={today.key} day={today} limit={current.limit} />}
      caption={
        <p className="col-span-full flex justify-between gap-6 text-note text-muted-foreground">
          <span>{clockTime(today.from, fast)}</span>
          {state && fast && (
            <span className="max-md:hidden">Times are the agent’s own clock, which runs {state.clockSpeed}x faster in practice.</span>
          )}
          <span>{name === "Today" ? "Now" : clockTime(today.to, fast)}</span>
        </p>
      }
      below={
        <>
          <div className="mx-gutter empty:hidden">
            <Failure view={view} tasks={["explain"]} />
          </div>
          <DayLines day={today} txs={txs} />
          {earlier.map((day) => (
            <EarlierDay key={day.key} day={day} name={dayName(day.to, now)} txs={txs} />
          ))}
          {live && earlier.length === 0 && (
            <p className="mx-gutter pt-5 text-note text-muted-foreground">This is as far back as its log goes.</p>
          )}
        </>
      }
    />
  );
}

function DayLines({ day, txs }: { readonly day: Day; readonly txs: readonly TxRecord[] }) {
  const [all, setAll] = useState(false);
  const pinned = day.entries.slice(FIRST_LINES).filter(({ kind }) => kind === "refused").slice(0, PINNED_REFUSALS);
  const shown = all ? day.entries : [...day.entries.slice(0, FIRST_LINES), ...pinned];
  const hidden = day.entries.length - shown.length;
  return (
    <>
      <ul>
        {shown.map((entry) => <EntryLine key={entry.id} entry={entry} txs={txs} />)}
        {hidden === 0 && <QuietLine day={day} />}
      </ul>
      {hidden > 0 && (
        <p className="mx-gutter py-4">
          <Button variant="link" size="inline" onClick={() => setAll(true)}>
            Show the other {hidden}
          </Button>
        </p>
      )}
    </>
  );
}

/** The day's many looks that led to nothing, in one line. */
function QuietLine({ day: { idle, lendingMoves } }: { readonly day: Day }) {
  const looks = idle.holding + idle.flat;
  if (looks + lendingMoves === 0) return null;
  return (
    <Collapsible render={<li />} className="group/entry mx-gutter border-b">
      <CollapsibleTrigger className="grid w-full cursor-pointer items-baseline gap-x-3.5 gap-y-0.5 py-3.5 text-left text-muted-foreground max-md:grid-cols-[minmax(0,1fr)_1.25rem] md:grid-cols-[6rem_minmax(0,1fr)_1.5rem] md:gap-x-6 md:py-4.5">
        <span className="max-md:col-span-full max-md:text-note">All day</span>
        <span className="group-hover/entry:underline">Looked and did nothing, {count(looks, "time")}.</span>
        <span aria-hidden="true" className="text-right font-semibold">
          <span className="group-data-open/entry:hidden">+</span>
          <span className="hidden group-data-open/entry:inline">−</span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-1.5 pb-6 text-note md:pr-12 md:pl-30">
        {idle.holding > 0 && <p>{count(idle.holding, "time")} it had a trade open and saw no reason to sell.</p>}
        {idle.flat > 0 && <p>{count(idle.flat, "time")} it saw no reason to buy.</p>}
        {lendingMoves > 0 && <p>{count(lendingMoves, "time")} it lent out idle money on Blend, or took it back.</p>}
      </CollapsibleContent>
    </Collapsible>
  );
}

function EarlierDay({ day, name, txs }: { readonly day: Day; readonly name: string; readonly txs: readonly TxRecord[] }) {
  const closed = day.trades.filter(({ to }) => to !== null).length;
  return (
    <Collapsible className="group/day mt-8">
      <CollapsibleTrigger className="mx-gutter flex w-[calc(100%-2*var(--gutter))] cursor-pointer flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b-8 border-foreground pb-3 text-left">
        <b className="font-[680] group-hover/day:underline">{name}</b>
        <span className="text-note text-muted-foreground">
          {count(closed, "trade")}. {closed > 0 && day.made !== null && `${madeWords(day.made)} `}
          {refusedWords(day.refused.length)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <DayLines day={day} txs={txs} />
      </CollapsibleContent>
    </Collapsible>
  );
}
