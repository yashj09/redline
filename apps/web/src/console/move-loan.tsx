import { ArrowRightIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchAdoptPlan, fetchRefinancePlan } from "@/lib/api";
import {
  formatUsdc,
  formatXlm,
  type AdoptableLoanPlanView,
  type AdoptPlanEntryView,
  type RefinancePlanView,
  type TxRecord,
} from "@/lib/wire";
import { ActionButton } from "./action-button";
import { Block, Fact, Facts } from "./block";
import { percent, ratio, type LendingPartProps } from "./lending-parts";
import { TxLink } from "./tx-link";
import { usePlan } from "./use-plan";

export function AdoptLoan({ actions, account, owner, busy }: LendingPartProps) {
  const { mandateId, lifecycle, strategyKind } = account;
  const { plan, loading, error, reload } = usePlan(owner && `${owner} ${mandateId} ${lifecycle}`, () => fetchAdoptPlan(mandateId));

  return (
    <Block title="Bring in a loan you already have" text="Moves a Blend loan from your wallet into this account with one signature.">
      {!owner ? (
        <p className="text-muted-foreground">Connect an owner to look for loans in your wallet.</p>
      ) : (
        <>
          <PlanStatus loading={loading && !plan} error={error} />
          {plan?.loans.length === 0 && <p className="text-muted-foreground">Your wallet has no Blend loan to move.</p>}
          {plan?.loans.map((loan) => (
            <AdoptEntry
              key={loan.kind === "adoptable" ? loan.fromPool : loan.pool}
              loan={loan}
              hedged={strategyKind === "hedge"}
              busy={busy}
              running={actions.busy === "adopt-loan"}
              onAdopt={({ fromPool, toPool, debtLimit }) => void actions.adoptLoan(fromPool, toPool, debtLimit.toString())}
            />
          ))}
          <PlanFooter busy={busy || loading} onReload={reload} label="Last move" tx={actions.adoptTx} />
        </>
      )}
    </Block>
  );
}

interface AdoptEntryProps {
  readonly loan: AdoptPlanEntryView;
  readonly hedged: boolean;
  readonly busy: boolean;
  readonly running: boolean;
  readonly onAdopt: (loan: AdoptableLoanPlanView) => void;
}

function AdoptEntry({ loan, hedged, busy, running, onAdopt }: AdoptEntryProps) {
  if (loan.kind === "unsupported") {
    return (
      <Alert>
        <AlertTitle>The loan in {loan.poolName} can’t be moved</AlertTitle>
        <AlertDescription>{loan.reason}</AlertDescription>
      </Alert>
    );
  }
  return (
    <>
      <LoanMove plan={loan} />
      <p className="text-muted-foreground">
        Repays up to {formatUsdc(loan.debtLimit, 4)}. What is left of that stays in the account.
        {!hedged && " This account\u2019s strategy will not protect the loan, and its price moves will count towards the brakes."}
      </p>
      <div>
        <ActionButton disabled={busy || !loan.canExecute} running={running} onClick={() => onAdopt(loan)}>
          Move it into this account
        </ActionButton>
      </div>
    </>
  );
}

export function Refinance({ actions, account, lending, busy }: LendingPartProps) {
  const { mandateId, mode, lifecycle } = account;
  const key = lending.refinancerEnabled ? `${mandateId} ${mode} ${lifecycle} ${lending.loan?.pool}` : null;
  const { plan, loading, error, reload } = usePlan(key, () => fetchRefinancePlan(mandateId));

  return (
    <Block title="Move the loan to a newer pool" text="Blend V2 to V2.1 in one transaction. If any step fails, nothing changes.">
      {!lending.refinancerEnabled ? (
        <p className="text-muted-foreground">This account’s rules leave out refinancing.</p>
      ) : (
        <>
          <PlanStatus loading={loading && !plan} error={error} />
          {plan && !plan.supportedRoute && (
            <p>
              The loan is already in {plan.fromPoolName} at {percent(plan.sourceBorrowAprPct)}. There is no route back.
            </p>
          )}
          {plan?.supportedRoute && (
            <>
              <LoanMove plan={plan} />
              <div>
                <ActionButton
                  disabled={busy || !plan.canExecute}
                  running={actions.busy === "refinance"}
                  onClick={() => void actions.refinance(plan.toPool, plan.receiver)}
                >
                  Move the loan
                </ActionButton>
              </div>
            </>
          )}
          <PlanFooter busy={busy || loading} onReload={reload} label="Last move" tx={actions.refinanceTx} />
        </>
      )}
    </Block>
  );
}

/** Before and after, for any loan that changes pool. */
function LoanMove({ plan }: { readonly plan: RefinancePlanView | AdoptableLoanPlanView }) {
  const change = (before: string, after: string) => (
    <span className="inline-flex items-center gap-1.5">
      {before} <ArrowRightIcon className="size-4" aria-label="to" /> {after}
    </span>
  );
  return (
    <>
      <p className="text-xl font-bold tracking-tight">{change(plan.fromPoolName, plan.toPoolName)}</p>
      <Facts>
        <Fact label="Moves" note={`owing ${formatUsdc(plan.debtAmount)}`}>
          {formatXlm(plan.collateralAmount)}
        </Fact>
        <Fact label="Yearly cost" note={`${plan.aprDeltaBps >= 0 ? "+" : ""}${plan.aprDeltaBps} bps`}>
          {change(percent(plan.sourceBorrowAprPct), percent(plan.destBorrowAprPct))}
        </Fact>
        <Fact label="Health" note={`Blend: ${ratio(plan.healthBlend.before)} to ${ratio(plan.healthBlend.after)}`}>
          {change(ratio(plan.healthFeed.before), ratio(plan.healthFeed.after))}
        </Fact>
      </Facts>
      {plan.destinationCostsMore && (
        <Alert variant="destructive">
          <AlertTitle>The new pool costs more</AlertTitle>
          <AlertDescription>
            {plan.toPoolName} charges {plan.aprDeltaBps} bps a year more than {plan.fromPoolName}.
          </AlertDescription>
        </Alert>
      )}
      {plan.reason && (
        <Alert>
          <AlertTitle>Not possible yet</AlertTitle>
          <AlertDescription>{plan.reason}</AlertDescription>
        </Alert>
      )}
    </>
  );
}

function PlanStatus({ loading, error }: { readonly loading: boolean; readonly error: string | null }) {
  if (loading) return <Skeleton className="h-24 w-full" />;
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>Could not read the pools</AlertTitle>
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}

interface PlanFooterProps {
  readonly busy: boolean;
  readonly onReload: () => void;
  readonly label: string;
  readonly tx: TxRecord | null;
}

function PlanFooter({ busy, onReload, label, tx }: PlanFooterProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
      <ActionButton size="sm" variant="secondary" disabled={busy} onClick={onReload}>
        Check again
      </ActionButton>
      {tx && (
        <span>
          {label} {tx.status === "SUCCESS" ? "went through" : "failed"}: <TxLink tx={tx} />
        </span>
      )}
    </div>
  );
}
