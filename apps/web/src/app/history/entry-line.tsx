import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { txExplorerUrl, type DecisionView, type TxRecord } from "@/lib/wire";
import { useOwner } from "../context";
import { TxLink } from "../tx-link";
import type { Entry } from "./history";
import { clockTime, makeUp, numbers, ruleCheck } from "./history-words";

interface EntryLineProps {
  readonly entry: Entry;
  readonly txs: readonly TxRecord[];
}

export function EntryLine({ entry, txs }: EntryLineProps) {
  const { kind, at, since, title, detail, decisions } = entry;
  const refused = kind === "refused";
  const fast = (useOwner().view.state?.clockSpeed ?? 1) > 1;
  const times = refused || kind === "held-back" ? decisions.length : 1;
  return (
    <Collapsible
      render={<li />}
      className={cn("group/entry", refused ? "relative border-b-8 border-line px-gutter" : "mx-gutter border-b")}
    >
      <CollapsibleTrigger className="grid w-full cursor-pointer items-baseline gap-x-3.5 gap-y-0.5 py-3.5 text-left max-md:grid-cols-[minmax(0,1fr)_1.25rem] md:grid-cols-[6rem_minmax(0,1fr)_1.5rem] md:gap-x-6 md:py-4.5">
        <time className="text-note text-muted-foreground tabular-nums max-md:col-span-full md:text-read">
          {clockTime(at, fast)}
        </time>
        <span className="text-pretty">
          <b
            className={cn(
              "font-[680] decoration-2 underline-offset-[0.2em] group-hover/entry:underline",
              refused && "text-line",
            )}
          >
            {title}
          </b>{" "}
          {detail} {times > 1 && `${times} times.`}
        </span>
        <span aria-hidden="true" className="text-right font-semibold">
          <span className="group-data-open/entry:hidden">+</span>
          <span className="hidden group-data-open/entry:inline">−</span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex max-w-[57.5rem] flex-col gap-1.5 pb-6 text-note md:pr-12 md:pl-30">
        {since !== undefined && (
          <p>
            <b className="font-[680]">Time.</b> From {clockTime(since, fast)} to {clockTime(at, fast)}.
          </p>
        )}
        {decisions.length > 0 ? (
          (times > 1 ? decisions.slice(-1) : decisions).map((decision) => (
            <DecisionFacts key={decision.id} decision={decision} txs={txs} many={times === 1 && decisions.length > 1} />
          ))
        ) : (
          <p>{entry.tx && <TxLink tx={entry.tx} />}</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

const STEP_NAMES: Readonly<Record<string, string>> = { open: "Going in.", reduce: "Coming out." };

function DecisionFacts({ decision, txs, many }: { readonly decision: DecisionView; readonly txs: readonly TxRecord[]; readonly many: boolean }) {
  const { store, view, live } = useOwner();
  const { id, intentKind, txHash, explanation, rationale } = decision;
  const trade = intentKind === "open" || intentKind === "reduce";
  // The state keeps only the newest transactions, but a live hash is always on the ledger.
  const tx = txHash && (txs.find(({ hash }) => hash === txHash) ?? { hash: txHash, explorerUrl: live ? txExplorerUrl(txHash) : null });
  const explaining = view.busy === "explain";
  const made = makeUp(decision);
  return (
    <div className="flex flex-col gap-1.5 not-first:mt-2">
      {many && <p className="font-[680]">{STEP_NAMES[intentKind]}</p>}
      {made && (
        <p>
          <b className="font-[680]">The trade.</b> {made}
        </p>
      )}
      {trade && (
        <>
          <p>
            <b className="font-[680]">Rule check.</b> {ruleCheck(decision, live)}
          </p>
          <p>
            <b className="font-[680]">Numbers.</b> {numbers(decision)}
          </p>
        </>
      )}
      <p>
        <b className="font-[680]">Transaction.</b>{" "}
        {tx ? <TxLink tx={tx} /> : live ? "Nothing was sent." : "Practice money, so nothing was sent to Stellar."}
      </p>
      <p className="text-muted-foreground">
        <b className="font-[680]">Its own note.</b> <span className="[overflow-wrap:anywhere]">{rationale}</span>
      </p>
      {explanation?.source === "ai" ? (
        <p>
          <b className="font-[680]">Explained by AI.</b> {explanation.text}
        </p>
      ) : (
        view.meta?.ai.enabled && (
          <p>
            <Button variant="link" size="inline" disabled={view.busy !== null} onClick={() => void store.explainDecision(id)}>
              {explaining && <Spinner data-icon="inline-start" />}
              Explain it in plain words
            </Button>
          </p>
        )
      )}
    </div>
  );
}
