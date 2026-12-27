import { lazy, Suspense } from "react";
import { PencilIcon } from "lucide-react";
import { ASKED_LIMIT } from "@/app/ask";
import { useOwner } from "@/app/context";
import { go } from "@/app/route";
import type { Evidence } from "@/app/status";
import { Button } from "@/components/ui/button";
import { shortUsd, usd } from "@/lib/money";
import { CHECKED_CONTRACT_URL, REFUSED_TX_URL } from "@/lib/proof";
import { Boundary } from "@/terminal/boundary";
import { ExplorerLink } from "@/terminal/links";
import { useTerminal } from "@/terminal/terminal-context";
import { LimitMeter } from "./limit-meter";
import { MeterBar } from "./meter-bar";
import { ReceiptLines } from "./receipt-lines";
import { brakeMeterOf, countdownOf } from "./meter";

const loadClosing = () => import("./closing-evidence");
const ClosingEvidence = lazy(async () => ({ default: (await loadClosing()).ClosingEvidence }));

/** The one thing that shows what the headline says. */
export function EvidenceView({ evidence }: { readonly evidence: Evidence }) {
  switch (evidence.kind) {
    case "limit":
      return <LimitEvidence />;
    case "brake":
      return <BrakeEvidence />;
    case "countdown":
      return <Countdown {...evidence} />;
    case "receipt":
      return <ReceiptLines {...evidence} />;
    case "closing":
      return <Boundary><Suspense fallback={null}><ClosingEvidence /></Suspense></Boundary>;
    case "quote":
      return (
        <figure className="flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">What the agent said</figcaption>
          <blockquote className="border-l-2 border-brake pl-3 text-base text-pretty [overflow-wrap:anywhere]">{evidence.text}</blockquote>
        </figure>
      );
  }
}

interface FrameProps {
  readonly amount: string;
  readonly what: string;
  readonly mark: React.ReactNode;
  readonly children: React.ReactNode;
  readonly foot: React.ReactNode;
}

/** An amount and what it counts, the mark it is held against, the meter, and a line of small print. */
function Frame({ amount, what, mark, children, foot }: FrameProps) {
  return (
    <div className="flex flex-col gap-3.5 max-lg:gap-2.5 short:gap-2">
      <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
        <p>
          <span className="text-figure">{amount}</span> <span className="ml-1 text-sm text-soft max-lg:text-xs">{what}</span>
        </p>
        <p className="text-lg max-lg:text-sm">{mark}</p>
      </div>
      {children}
      <div className="flex min-h-4.5 items-center justify-between gap-3 text-xs whitespace-nowrap text-muted-foreground max-lg:text-2xs">{foot}</div>
    </div>
  );
}

function LimitEvidence() {
  const { view } = useOwner();
  const { ask, accounts: { current } } = view;
  const own = current?.limit ?? ASKED_LIMIT;
  // The question goes to one public contract. While it stands, the limit is that contract's, and the owner's money is not in it.
  const elsewhere = ask.kind !== "none" && own !== ASKED_LIMIT ? ask : null;
  const limit = ask.kind === "none" ? own : ASKED_LIMIT;
  const held = elsewhere ? 0 : (current?.inMarket ?? 0);
  return (
    <Frame
      amount={usd(elsewhere?.amount ?? held)}
      what={elsewhere ? "asked for" : "in market"}
      mark={<span className="text-line">{usd(limit)} {elsewhere ? "test limit" : <><span className="max-[370px]:hidden">contract </span>limit</>}</span>}
      foot={<LimitFoot own={own} />}
    >
      <LimitMeter limit={limit} held={held} ask={ask} />
    </Frame>
  );
}

function LimitFoot({ own }: { readonly own: number }) {
  const { ask } = useOwner().view;
  const { editing, edit } = useTerminal();
  if (ask.kind === "answered") {
    const { answer } = ask;
    return (
      <>
        <span className={answer.kind === "refused" ? "font-semibold text-line" : undefined}>
          {answer.kind === "refused" ? <><span className="max-[370px]:hidden">#7 OrderTooLarge</span><span className="min-[371px]:hidden">Error #7</span></> : answer.kind === "within-limits" ? "Size check passed" : "No verdict"}
        </span>
        {answer.kind !== "unavailable" && (
          <span className="max-[1399px]:hidden">Ledger {answer.ledger} · {answer.elapsedMs} ms</span>
        )}
        <span className="flex gap-3">
          {answer.kind !== "unavailable" && <ExplorerLink href={CHECKED_CONTRACT_URL}>Contract</ExplorerLink>}
          {answer.kind === "within-limits" ? !editing && <Edit /> : <ExplorerLink href={REFUSED_TX_URL}>{answer.kind === "refused" ? "Submitted order" : "$50 order it refused earlier"}</ExplorerLink>}
        </span>
      </>
    );
  }
  return (
    <>
      <span className="truncate">
        <span className="max-lg:hidden">{own === ASKED_LIMIT ? <>Asks the real contract<span className="max-xl:hidden"> on testnet</span>.</> : `The test contract\u2019s own limit is ${shortUsd(ASKED_LIMIT)}.`} </span>
        <span className="max-[370px]:hidden lg:hidden">On Stellar testnet. </span><span className="min-[371px]:hidden">On testnet. </span>No order <span className="max-lg:hidden">is </span>sent.
      </span>
      {ask.kind === "none" && !editing && <Edit />}
    </>
  );

  function Edit() {
    return (
      <Button variant="link" size="inline" onClick={() => edit(true)}>
        <PencilIcon data-icon="inline-start" />
        Edit test
      </Button>
    );
  }
}

function BrakeEvidence() {
  const { current } = useOwner().view.accounts;
  if (!current) return null;
  const { lost, brake } = current;
  const { cells, wall, marks } = brakeMeterOf(brake, lost);
  const over = Math.round((lost - brake) * 100) / 100;
  return (
    <Frame
      amount={usd(lost)}
      what={over > 0 ? "total loss" : "lost so far"}
      mark={<span className="text-brake">{usd(brake)} agent brake</span>}
      foot={
        <>
          <span>{over > 0 ? <>Overshot by <b className="font-bold text-brake">{usd(over)}</b></> : "The agent brakes itself. No contract stops a loss."}</span>
          {over > 0 && <Button variant="link" size="inline" onClick={() => go("journal")}>Review the loss</Button>}
        </>
      }
    >
      <MeterBar
        cells={cells}
        mark={{ at: wall, tone: "brake" }}
        ticks={marks.map(({ at, dollars }) => ({ at, text: dollars === 0 ? "$0" : usd(dollars) }))}
        label={`Lost ${usd(lost)}, against a brake at ${usd(brake)}.`}
      />
    </Frame>
  );
}

function Countdown({ left, of }: Extract<Evidence, { kind: "countdown" }>) {
  const { view } = useOwner();
  const speed = view.state?.clockSpeed ?? 1;
  const allowed = view.accounts.current?.silenceAllowed ?? 0;
  const seconds = Math.ceil(left);
  return (
    <Frame
      amount={`${seconds} s`}
      what="until anyone can close it"
      mark={<span className="text-sm font-normal text-soft">of {Math.round(of)} s</span>}
      foot={<span>{`${allowed} s of silence${speed > 1 ? `, on a clock that runs ${speed}×` : " is what the contract allows"}.`}</span>}
    >
      <MeterBar cells={countdownOf(left, of)} ticks={[{ at: 0, text: "0 s" }, { at: 1, text: `${Math.round(of)} s` }]} label={`${seconds} seconds left.`} />
    </Frame>
  );
}
