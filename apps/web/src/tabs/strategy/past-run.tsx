import { useEffect, useState } from "react";
import { wordsFor } from "@/app/strategy-words";
import type { Draft } from "@/app/rules";
import { useOwner } from "@/app/context";
import { Skeleton } from "@/components/ui/skeleton";
import { signedUsd } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Candle } from "@/market/candles";
import { Chart } from "@/market/chart";
import type { PastAnswer } from "@/market/past-run";
import { useTerminal } from "@/terminal/terminal-context";

const SETTLE_MS = 250;
/** The store reads the prices again only when they are old. */
const LOOK_AGAIN_MS = 60_000;
const NONE: readonly never[] = [];

/** Runs the chosen strategy's own code over the last real prices, and draws what it would have done. */
export function PastRun({ draft, chart }: { readonly draft: Draft; /** A phone only has room for it while someone picks. */ readonly chart: boolean }) {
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
    <section aria-label="On past prices" className="flex shrink-0 flex-col gap-1.5 border-t px-4 py-3 max-lg:px-3.5 max-lg:py-2.5 short:py-2">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs whitespace-nowrap text-muted-foreground">
        <span className="font-semibold text-soft">{hours > 0 ? `Last ${hours} hours` : "Last hours"}</span>
        <span>real prices, simulated</span>
      </h3>
      <p role="status" className="lg:min-h-10 text-xs leading-5 text-pretty text-soft">
        {past.length === 0
          ? pastStatus === "loading" ? "Reading real XLM trades from Stellar." : "Horizon isn\u2019t answering, so there are no past prices to try it on."
          : answer === null ? "Trying it on them." : <Result answer={answer} name={name} />}
      </p>
      {past.length > 0 && answer?.kind !== "cannot" && (
        <div className={cn("flex h-28 short:h-24 shorter:h-20", !chart && "max-lg:hidden")}>
          <Chart whole candles={past} marks={answer?.run.marks ?? NONE} entry={null} label={`Real XLM prices over ${hours} hours, with the trades ${name} would have made.`} />
        </div>
      )}
      {past.length === 0 && pastStatus === "loading" && <Skeleton className="h-28 max-lg:hidden short:h-24" />}
    </section>
  );
}

function Result({ answer, name }: { readonly answer: PastAnswer; readonly name: string }) {
  if (answer.kind === "cannot") return <>{name} can’t be tried on past prices. {answer.why}</>;
  const { run: { trades, result, braked } } = answer;
  if (trades === 0) return <>{name} would have made no trades. The price moved too little.</>;
  return (
    <>
      It would have made {trades} {trades === 1 ? "trade" : "trades"}, and{" "}
      <b className={result > 0 ? "font-bold text-gain" : "font-bold text-foreground"}>{signedUsd(result)}</b> with fees.
      {braked ? <span className="text-brake"> It hit its brake.</span> : " Not a promise."}
    </>
  );
}
