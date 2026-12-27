import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useOwner } from "@/app/context";
import { makeUp, numbers, ruleCheck } from "@/app/history-words";
import { clockTime } from "@/lib/time";
import type { JournalRow } from "@/app/journal";
import { CHECKED_CONTRACT_URL, REFUSED_TX_URL } from "@/lib/proof";
import { txExplorerUrl } from "@/lib/units";
import type { DecisionView, TxRecord } from "@/lib/wire";
import { ExplorerLink, TxLink } from "@/terminal/links";

const STEPS: Readonly<Record<string, string>> = { open: "Going in", reduce: "Coming out" };

const SAYS: Readonly<Record<string, { readonly live: string; readonly practice: string }>> = {
  Price: { live: "Trades on a scripted price are real testnet trades.", practice: "A script moves the practice price, so you can see what the agent does." },
  "Check-in": { live: "Without these, the contract lets anyone close the account.", practice: "Without these, anyone could close the account. In practice, nothing is sent to Stellar for them." },
};

/** Behind one line: who checked it, the numbers, and the transaction. */
export function RowDetails({ row, txs }: { readonly row: JournalRow; readonly txs: readonly TxRecord[] }) {
  const { entry, answered, since, at } = row;
  const { view, live } = useOwner();
  const speed = view.state?.clockSpeed ?? 1;
  if (answered) {
    const { answer } = answered;
    return (
      <Facts>
        <Fact name="rule check">
          {answer.kind === "refused" ? "The deployed contract on Stellar testnet answered with error #7 OrderTooLarge."
            : answer.kind === "within-limits" ? "The deployed contract let the size pass. The call then stopped at the signed price, which a visitor doesn\u2019t have."
              : `${answer.reason}, so there is no verdict.`}
        </Fact>
        {answer.kind !== "unavailable" && <Fact name="ledger">{answer.ledger}, answered in {answer.elapsedMs} ms</Fact>}
        <Fact name="transaction">
          None. It was a simulated call, so nothing was submitted. <ExplorerLink href={CHECKED_CONTRACT_URL}>contract</ExplorerLink>{" "}
          <ExplorerLink href={REFUSED_TX_URL}>a submitted $50 trade</ExplorerLink>
        </Fact>
      </Facts>
    );
  }
  if (!entry) return <p className="text-soft">{SAYS[row.tag]?.[live ? "live" : "practice"] ?? "Nothing more to say about this one."}</p>;
  const { decisions, tx, kind } = entry;
  const repeated = kind === "refused" || kind === "held-back";
  const shown = repeated ? decisions.slice(-1) : decisions;
  return (
    <div className="flex flex-col gap-3">
      {since !== undefined && <p>From {clockTime(since, speed > 1)} to {clockTime(at, speed > 1)}.</p>}
      {shown.length > 0
        ? shown.map((decision) => <Decision key={decision.id} decision={decision} txs={txs} many={shown.length > 1} />)
        : tx && <Facts><Fact name="transaction"><TxLink tx={tx} /></Fact></Facts>}
    </div>
  );
}

const Facts = ({ children }: { readonly children: React.ReactNode }) => (
  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 max-md:grid-cols-1">{children}</dl>
);

function Fact({ name, children }: { readonly name: string; readonly children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="[overflow-wrap:anywhere] whitespace-normal max-md:mb-1">{children}</dd>
    </>
  );
}

function Decision({ decision, txs, many }: { readonly decision: DecisionView; readonly txs: readonly TxRecord[]; readonly many: boolean }) {
  const { store, view, live } = useOwner();
  const { id, intentKind, txHash, explanation, rationale } = decision;
  const trade = intentKind === "open" || intentKind === "reduce";
  // The state keeps only the newest transactions, but a live hash is always on the ledger.
  const tx = txHash && (txs.find(({ hash }) => hash === txHash) ?? { hash: txHash, explorerUrl: live ? txExplorerUrl(txHash) : null });
  const made = makeUp(decision);
  return (
    <div>
      {many && <h4 className="font-bold">{STEPS[intentKind]}</h4>}
      <Facts>
        {made && <Fact name="the trade">{made}</Fact>}
        {trade && (
          <>
            <Fact name="rule check">{ruleCheck(decision, live)}</Fact>
            <Fact name="numbers">{numbers(decision)}</Fact>
          </>
        )}
        <Fact name="transaction">
          {tx ? <TxLink tx={tx} /> : live ? "Nothing was sent." : "Practice money, so nothing was sent to Stellar."}
        </Fact>
        <Fact name="its own note"><span className="text-muted-foreground">{rationale}</span></Fact>
        {explanation?.source === "ai" && <Fact name="explained by AI">{explanation.text}</Fact>}
      </Facts>
      {explanation?.source !== "ai" && view.meta?.ai.enabled && (
        <Button variant="link" size="inline" disabled={view.busy !== null} onClick={() => void store.explainDecision(id)}>
          {view.busy === "explain" && <Spinner data-icon="inline-start" />}
          Explain it in plain words
        </Button>
      )}
    </div>
  );
}
