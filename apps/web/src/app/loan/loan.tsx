import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { contractExplorerUrl, type LendingView } from "@/lib/wire";
import { usd } from "@/stage/money";
import type { Account } from "../account";
import { useCurrent, useOwner } from "../context";
import { Frame, LineLabels } from "../frame";
import { Failure, RouteLink } from "../parts";
import { go } from "../route";
import { GUARD_DRAFT } from "../rules";
import { GUARD } from "../strategy-words";
import { ExplorerLink, TxLink } from "../tx-link";
import { LoanPart } from "./loan-part";
import { loanRisk, loanTitle, yearly } from "./loan-words";
import { AdoptLoan, Refinance } from "./move-loan";
import { NewLoan } from "./new-loan";
import { RepayLoan } from "./repay-loan";

/** Live only. A loan belongs to one agent's account, next to the money it trades with. */
export function Loan() {
  const { view } = useOwner();
  const account = useCurrent();
  const { lending, strategyKind } = account.row;
  const closed = account.status === "closed";
  const { loan } = lending;
  const feed = view.state?.feed ?? null;
  const { loanTx } = view;

  return (
    <Frame
      kind="page"
      title={loan ? "Your loan." : "Loans and idle money."}
      sub={<p>Everything here is on Blend, a lending protocol on Stellar.</p>}
      band={<LineLabels limit={account.limit} right="Held by a Stellar contract" />}
      side={
        !lending.enabled ? (
          <LoanPart title="Lending is off for this agent." text={<p>You left it out when you set the agent up, and that can’t be changed later.</p>}>
            <RouteLink to="setup">Set up another agent</RouteLink>
          </LoanPart>
        ) : (
          <div className="flex w-full flex-col">
            <div className="pt-6 empty:hidden">
              <Failure view={view} tasks={["recall", "open-loan", "close-loan", "adopt-loan", "refinance"]} />
            </div>
            {loanTx && (
              <p className="pt-6">
                <b className="font-[680]">Done.</b> <TxLink tx={loanTx} />
              </p>
            )}
            {loan && (
              <LoanPart
                title={loanTitle(loan, feed)}
                text={
                  <>
                    {closed && <p>Its account is closed. Repay the loan, and the XLM behind it goes to your wallet.</p>}
                    <p>{loanRisk(loan, account, feed)}</p>
                    <p>
                      It costs {yearly(loan.borrowAprPct)} in{" "}
                      <ExplorerLink href={contractExplorerUrl(loan.pool)}>{loan.poolName}</ExplorerLink>. Its health is{" "}
                      {loan.healthFeed?.toFixed(2) ?? "unknown"} at our price and {loan.healthBlend?.toFixed(2) ?? "unknown"} at
                      Blend’s. Blend can sell the XLM at 1.00.
                      {!closed && ` The guard starts below ${loan.triggerHealth.toFixed(2)} and stops above ${loan.releaseHealth.toFixed(2)}.`}
                    </p>
                  </>
                }
              >
                <RepayLoan loan={loan} lending={lending} closed={closed} />
              </LoanPart>
            )}
            {!closed && (
              <>
                {loan ? <Refinance account={account} lending={lending} /> : <NewLoan account={account} lending={lending} />}
                {!loan && <AdoptLoan account={account} />}
                {strategyKind !== GUARD && <GuardIt />}
                <IdleMoney account={account} lending={lending} />
              </>
            )}
          </div>
        )
      }
    />
  );
}

function GuardIt() {
  const { store } = useOwner();
  return (
    <LoanPart
      title="Only a loan guard protects a loan."
      text={<p>This agent trades another way, so it would let a loan fall. The price of the XLM behind the loan also counts towards its brake.</p>}
    >
      <Button
        variant="outline"
        onClick={() => {
          store.setDraft(GUARD_DRAFT);
          go("setup");
        }}
      >
        Set up a loan guard
      </Button>
    </LoanPart>
  );
}

function IdleMoney({ account, lending }: { readonly account: Account; readonly lending: LendingView }) {
  const { store, view } = useOwner();
  const busy = view.busy !== null;
  return (
    <LoanPart
      title={account.lent > 0 ? `${usd(account.lent)} is lent out.` : "Nothing is lent out."}
      text={
        <p>
          {account.lent > 0
            ? "It is money the agent isn\u2019t using. It earns interest until the agent needs it. If you call it back, the agent lends it out again while it may trade."
            : "Once it may trade, has no trade open and holds more than $2.00, the agent lends out what it isn\u2019t using."}
        </p>
      }
    >
      {lending.idleSupplies.map(({ pool, poolName, amount, supplyAprPct }) => (
        <div key={pool} className="flex flex-col items-start gap-2">
          <p>
            {usd(Number(amount) / 1e7)} in <ExplorerLink href={contractExplorerUrl(pool)}>{poolName}</ExplorerLink>, earning{" "}
            {yearly(supplyAprPct)}.
          </p>
          <Button variant="outline" disabled={busy} onClick={() => void store.recall(pool)}>
            {view.busy === "recall" && <Spinner data-icon="inline-start" />}
            Call it back
          </Button>
        </div>
      ))}
    </LoanPart>
  );
}
