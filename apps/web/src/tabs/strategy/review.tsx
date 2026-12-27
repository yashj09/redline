import { ArrowRightIcon } from "lucide-react";
import type { Account } from "@/app/account";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { changesIn, endDate, tradeSize } from "@/app/review";
import { go } from "@/app/route";
import { cannotPractise, whyNotInPractice, wordsFor } from "@/app/strategy-words";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { shortUsd, usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Failure } from "@/terminal/failure";
import { Row, Rows } from "@/terminal/rows";
import { Connect } from "./connect";
import { StartSteps } from "./start-steps";
import type { RulesForm } from "./use-rules";
import { WordsDialog } from "./words-dialog";

interface ReviewProps {
  readonly form: RulesForm;
  readonly account: Account | null;
}

/** The whole agreement in one column, with the button that makes it so at the end. */
export function Review({ form, account }: ReviewProps) {
  const { view, live } = useOwner();
  if (view.setup) return <StartSteps run={view.setup} />;
  if (live && !view.state?.owner) return <Connect />;
  return <Agreement form={form} account={account} />;
}

function Agreement({ form: { rules, before, ready }, account }: ReviewProps) {
  const { store, view, live } = useOwner();
  const { state, busy, draft, meta, options } = view;
  const { limit, leverage, brake, silence, fee, days, strategy } = rules;
  const changes = before ? changesIn(before, rules) : [];
  const restarts = account !== null && (account.needsYou || account.status === "stopped");
  const { name, opens } = wordsFor(strategy, options);
  const now = state?.now ?? Math.floor(Date.now() / 1_000);

  return (
    <div className="flex flex-col gap-3 short:gap-2">
      <div>
        <p className="text-xs font-semibold tracking-[0.06em] text-soft">{account ? nameOf(account, options) : "XLM-PERP"}</p>
        <h3 className="text-figure">{account ? (changes.length > 0 ? "Your changes" : "No changes yet") : name}</h3>
        {account ? (
          changes.length > 0 && <ul className="mt-1 flex flex-col">{changes.map((line) => <li key={line} className="first-letter:uppercase">{line}</li>)}</ul>
        ) : (
          <p className="text-pretty text-soft">Opens {opens} positions of {shortUsd(tradeSize(limit))} at a time.</p>
        )}
      </div>
      <Rows>
        {!account && <Row name="Deposit">{usd(draft.deposit)}</Row>}
        <Row name="Contract limit"><b className="font-bold text-line">{usd(limit)}</b></Row>
        <Row name="Leverage at entry">{leverage}×</Row>
        <Row name="Duration">{days} days <span className="text-muted-foreground">· {endDate(now, days)}</span></Row>
      </Rows>
      <Separator />
      <Note title="The brake can overshoot" tone="text-brake">The agent tries to stop at a {usd(brake)} loss. A fast market can take more. Only you can restart it.</Note>
      <Note title="If the agent goes silent">After {silence} s, anyone can close the account{fee > 0 && ` for ${usd(fee)}`}. The rest goes to your wallet.</Note>
      <Note title="Only you can change the rules">The agent can’t raise its limit or send your money anywhere else.</Note>
      {!live && cannotPractise(strategy) && (
        <Alert variant="destructive">
          <AlertTitle>{name} can’t trade in practice.</AlertTitle>
          <AlertDescription>{whyNotInPractice(strategy)} It will check in, and wait.</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2 pt-1 lg:sticky lg:-bottom-4 lg:-mb-4 lg:border-t lg:border-hair lg:bg-card lg:pt-3 lg:pb-4 short:-bottom-3 short:-mb-3 short:pt-2 short:pb-3">
        {account ? (
          <Button
            size="xl"
            className="w-full"
            disabled={!ready || busy !== null || (changes.length === 0 && !restarts)}
            onClick={async () => {
              if (await store.save(account.id, rules)) go("dashboard");
            }}
          >
            {busy === "save" && <Spinner data-icon="inline-start" />}
            {restarts ? "Save and start" : "Save the changes"}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        ) : (
          <Button
            size="xl"
            className="w-full"
            disabled={!ready || busy !== null || !state}
            onClick={async () => {
              if (await store.startSetup()) go("dashboard");
            }}
          >
            {draft.deposit > 0 ? `Start with ${usd(draft.deposit)}` : "Start with no money"}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        )}
        <p className="text-xs text-pretty text-muted-foreground">
          {account
            ? restarts ? "Its brake counts from the money it has when it starts." : "The agent keeps trading. An open trade stays open."
            : `Makes a ${live ? "" : "practice "}contract, ${draft.deposit > 0 ? "deposits the money, " : ""}allows trading and starts the agent.`}
        </p>
        <Failure tasks={["save", "setup", "connect-demo", "connect-wallet"]} />
        {!account && meta?.ai.enabled && <p><WordsDialog /></p>}
      </div>
    </div>
  );
}

function Note({ title, tone, children }: { readonly title: string; readonly tone?: string; readonly children: React.ReactNode }) {
  return (
    <div>
      <h4 className={cn("font-semibold", tone)}>{title}</h4>
      <p className="text-pretty text-soft">{children}</p>
    </div>
  );
}
