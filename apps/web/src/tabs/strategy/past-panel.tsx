import { useEffect, useState } from "react";
import { wordsFor } from "@/app/strategy-words";
import type { Draft } from "@/app/rules";
import { useOwner } from "@/app/context";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { signedUsd } from "@/lib/money";
import type { Candle } from "@/market/candles";
import { Chart } from "@/market/chart";
import type { PastAnswer } from "@/market/past-run";
import { Panel, PanelBody } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";

const SETTLE_MS = 250;
/** The store reads the prices again only when they are old. */
const LOOK_AGAIN_MS = 60_000;
const NONE: readonly never[] = [];

/** Runs the chosen strategy's own code over the last real prices, and draws what it would have done. */
export function PastPanel({ draft }: { readonly draft: Draft }) {
  const { market: { past: newest, pastStatus }, readHours } = useTerminal();
  const [hoursPast, setHoursPast] = useState<readonly Candle[]>(NONE);
  const past = hoursPast.length > 0 ? hoursPast : newest;
  const { view } = useOwner();
  const { strategy, limit, brake, leverage, deposit } = draft;
  /** What the answer is about. An answer to other rules is not shown for these. */
  const question = [strategy, limit, brake, leverage, deposit].join(" ");
  const [answered, setAnswered] = useState<{ readonly question: string; readonly answer: PastAnswer } | null>(null);
  const answer = answered?.question === question ? answered.answer : null;

  useEffect(() => {
    let gone = false;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      void readHours().then((candles) => { if (!gone) setHoursPast(candles); }, () => undefined);
    };
    read();
    const timer = setInterval(read, LOOK_AGAIN_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [readHours, newest]);

  useEffect(() => {
    if (past.length === 0) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const { runPast } = await import("@/market/past-run");
      const next = await runPast(past, draft).catch((): PastAnswer => ({ kind: "cannot", why: "These rules can\u2019t be tried." }));
      if (!stale) setAnswered({ question, answer: next });
    }, SETTLE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // The rules a past price can test. The others are about people and time.
  }, [past, question]);

  const { name } = wordsFor(strategy, view.options);
  const hours = past.length === 0 ? 0 : Math.round((past.at(-1)!.at - past[0]!.at) / 3_600);
  return (
    <Panel title={hours > 0 ? `Last ${hours} hours on real prices` : "Last hours on real prices"} note="Simulated on past prices. Not a promise." className="min-h-56 flex-1">
      {past.length === 0 ? (
        <PanelBody className="flex">
          {pastStatus === "loading" ? <Skeleton className="flex-1" /> : <Nothing title="No past prices." text="Horizon isn\u2019t answering, so there is nothing to try it on." />}
        </PanelBody>
      ) : answer?.kind === "cannot" ? (
        <PanelBody className="flex">
          <Nothing title={`${name} can\u2019t be tried on past prices.`} text={answer.why} />
        </PanelBody>
      ) : (
        <>
          <p role="status" className="flex min-h-9 flex-wrap items-center gap-x-5 border-b border-hair px-3.5 py-1.5">
            {answer ? <Result answer={answer} name={name} /> : <span className="text-muted-foreground">Running it</span>}
          </p>
          <div className="flex min-h-36 flex-1">
            <Chart whole candles={past} marks={answer?.run.marks ?? NONE} entry={null} label={`Real XLM prices over ${hours} hours, with the trades ${name} would have made.`} />
          </div>
        </>
      )}
    </Panel>
  );
}

function Result({ answer: { run: { trades, result, braked } }, name }: { readonly answer: Extract<PastAnswer, { kind: "ran" }>; readonly name: string }) {
  if (trades === 0) return <span>{name} would not have traded. The price moved too little.</span>;
  return (
    <>
      <span><b className="font-bold">{trades}</b> <span className="text-muted-foreground">{trades === 1 ? "trade" : "trades"}</span></span>
      <span><b className={result > 0 ? "font-bold text-gain" : "font-bold"}>{signedUsd(result)}</b> <span className="text-muted-foreground">with fees</span></span>
      {braked && <span className="text-brake">it hit its loss brake</span>}
      <span className="text-muted-foreground max-sm:hidden">looking once a minute</span>
    </>
  );
}

function Nothing({ title, text }: { readonly title: string; readonly text: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
