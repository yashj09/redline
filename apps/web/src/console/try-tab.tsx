import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { formatUsdc, shortAddress, type StrategyRow } from "@/lib/wire";
import { ActionButton } from "./action-button";
import { Block, Fact, Facts } from "./block";
import { TxLink } from "./tx-link";
import type { ConsoleActions } from "./use-actions";
import { MODE_WORDS, UNWIND_WORDS } from "./words";

interface TryTabProps {
  readonly actions: ConsoleActions;
  readonly account: StrategyRow | null;
  readonly scenario: string | null;
  readonly live: boolean;
}

const SCRIPTS = [
  { name: "rally", label: "Raise XLM 3%" },
  { name: "crash", label: "Drop XLM 15%" },
] as const;

/** Things to throw at the agent and the contract. */
export function TryTab({ actions, account, scenario, live }: TryTabProps) {
  const busy = actions.busy !== null;
  return (
    <>
      <Block
        title="Script the price"
        text={`Replaces the live price with a script, for every account${live ? ". The trades it causes are real testnet trades" : ""}.`}
      >
        <div className="flex flex-wrap gap-3">
          {SCRIPTS.map(({ name, label }) => (
            <ActionButton
              key={name}
              variant="outline"
              disabled={busy}
              running={actions.busy === `scenario-${name}`}
              onClick={() => void actions.scenario(name)}
            >
              {label}
            </ActionButton>
          ))}
          <ActionButton variant="secondary" disabled={busy || !scenario} onClick={() => void actions.scenario(null)}>
            Back to the live price
          </ActionButton>
        </div>
        <p className="text-muted-foreground">
          {scenario ? `The price is following the \u201c${scenario}\u201d script.` : "The price is live."}
        </p>
      </Block>

      {account && (
        <>
          <ForceTrade actions={actions} account={account} live={live} busy={busy} />
          <CheckIns actions={actions} account={account} busy={busy} />
        </>
      )}
    </>
  );
}

interface AccountProps {
  readonly actions: ConsoleActions;
  readonly account: StrategyRow;
  readonly busy: boolean;
}

function ForceTrade({ actions, account, live, busy }: AccountProps & { readonly live: boolean }) {
  const { forced } = actions;
  const refused = forced?.tx.status === "FAILED";
  return (
    <Block
      title="Skip the agent’s own checks"
      text={`Sends a trade straight to the ${live ? "contract" : "practice contract"}. If your rules forbid it, only the contract is left to say no.`}
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <ActionButton variant="outline" disabled={busy} running={actions.busy === "force"} onClick={() => void actions.forceTrade()}>
          Try a trade anyway
        </ActionButton>
        <span className="text-muted-foreground">This account is {MODE_WORDS[account.mode].toLowerCase()} right now.</span>
      </div>
      {forced && (
        <Alert>
          <AlertTitle className={refused ? "text-line" : undefined}>{refused ? "Refused" : "The trade went through"}</AlertTitle>
          <AlertDescription>
            <span className="block">{forced.tx.error ?? "It was inside your rules."}</span>
            <TxLink tx={forced.tx} />
          </AlertDescription>
        </Alert>
      )}
    </Block>
  );
}

function CheckIns({ actions, account, busy }: AccountProps) {
  const { heartbeat, unwindable, lifecycle, limits } = account;
  const { unwound } = actions;
  const closed = lifecycle === "Unwound";
  const left = Math.max(0, heartbeat.lapsesAtLedger - heartbeat.currentLedger);
  return (
    <Block
      title="Kill it, then close it"
      text="Stop the check-ins. Once the window runs out, anyone can close the account and the money goes back to the owner."
    >
      <Facts>
        <Fact label="Check-ins" note={`Last at ledger ${heartbeat.lastLedger}`}>
          {closed ? "Over" : heartbeat.sending ? "Sending" : "Stopped"}
        </Fact>
        <Fact label="Window" note={`Now at ledger ${heartbeat.currentLedger}`}>
          {closed ? "\u2013" : `${left} ledgers left`}
        </Fact>
        <Fact label="Can anyone close it?">{closed ? "Closed" : unwindable ? `Yes. ${UNWIND_WORDS[unwindable]}` : "Not yet"}</Fact>
      </Facts>
      <div className="flex flex-wrap gap-3">
        <ActionButton
          variant="outline"
          disabled={busy || closed}
          running={actions.busy === "check-ins"}
          onClick={() => void actions.checkIns(!heartbeat.sending)}
        >
          {heartbeat.sending ? "Stop the check-ins" : "Resume the check-ins"}
        </ActionButton>
        <ActionButton disabled={busy || !unwindable} running={actions.busy === "unwind"} onClick={() => void actions.unwind()}>
          Close it as a passer-by
        </ActionButton>
      </div>
      {unwound && (
        <Alert>
          <AlertTitle>
            {formatUsdc(unwound.returnedToOwner)} back to the owner, {formatUsdc(unwound.bountyPaid)} to the passer-by
          </AlertTitle>
          <AlertDescription>
            <span className="block">
              Passer-by {shortAddress(unwound.stranger)}. The owner went from {formatUsdc(unwound.ownerBalanceBefore)} to{" "}
              {formatUsdc(unwound.ownerBalanceAfter)}.
            </span>
            <TxLink tx={unwound.tx} />
          </AlertDescription>
        </Alert>
      )}
      {!unwound && !closed && (
        <p className="text-muted-foreground">The fee for this account is {formatUsdc(limits.unwindBounty)}.</p>
      )}
    </Block>
  );
}
