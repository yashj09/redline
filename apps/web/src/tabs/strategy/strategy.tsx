import { useEffect, useState } from "react";
import type { Account } from "@/app/account";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { changesIn, reviewOf } from "@/app/review";
import { go } from "@/app/route";
import { BRAKE_FIELD, depositWords, LIMIT_FIELDS, type FieldWords } from "@/app/rule-fields";
import { cannotPractise, offered, trackRecord, whyNotInPractice, wordsFor } from "@/app/strategy-words";
import { whyNot } from "@/app/where";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Failure } from "@/terminal/failure";
import { Panel, PanelBody } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";
import { Connect } from "./connect";
import { PastPanel } from "./past-panel";
import { RuleField } from "./rule-field";
import { StartSteps } from "./start-steps";
import { useRules, type RulesForm } from "./use-rules";
import { WordsDialog } from "./words-dialog";

const TONES = { gain: "text-gain", faint: "text-faint", brake: "text-brake" } as const;

/** Sets up a new agent, or changes the rules of the one on screen. */
export default function Strategy() {
  const { store, view, live } = useOwner();
  const { state, busy, demo, accounts: { current }, setup } = view;
  const changeable = whyNot("rules", { current, live, closing: false }) === null ? current : null;
  const [chosen, setChosen] = useState<"new" | "change" | null>(null);
  // The practice agent is only there to watch, so a visitor who comes here first is after their own.
  const mode = setup || !changeable ? "new" : (chosen ?? (changeable.id === demo && !changeable.needsYou ? "new" : "change"));
  const account = mode === "change" ? changeable : null;
  const form = useRules(account);

  // Practice needs no key, so the page makes the owner itself.
  useEffect(() => {
    if (state && !live && !state.owner && !busy) void store.connectDemo();
  }, [state, live, busy, store]);

  return (
    <div className="grid h-full min-h-0 gap-2.5 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_minmax(0,20rem)] xl:grid-cols-[clamp(290px,23vw,330px)_minmax(0,1fr)_clamp(350px,30vw,460px)]">
      <Panel
        title="Strategy"
        note={
          changeable && !setup ? (
            <ToggleGroup
              size="xs"
              spacing={0}
              aria-label="Which agent"
              value={[mode]}
              onValueChange={([next]) => {
                if (next) setChosen(next as "new" | "change");
              }}
            >
              <ToggleGroupItem value="new">new agent</ToggleGroupItem>
              <ToggleGroupItem value="change">change this one</ToggleGroupItem>
            </ToggleGroup>
          ) : "pick one"
        }
      >
        <Strategies form={form} account={account} />
      </Panel>
      <div className="flex min-h-0 min-w-0 scroll-thin flex-col gap-2.5 overflow-y-auto">
        <Limits form={form} account={account} />
        <Money form={form} account={account} />
        <PastPanel draft={{ ...form.rules, deposit: account ? Math.max(1, Math.round(account.worth)) : view.draft.deposit }} />
      </div>
      <ReviewPanel form={form} account={account} />
    </div>
  );
}

interface PartProps {
  readonly form: RulesForm;
  readonly account: Account | null;
}

function Strategies({ form: { rules, change }, account }: PartProps) {
  const { view, live } = useOwner();
  const held = account !== null && account.inMarket > 0;
  return (
    <div className="min-h-0 flex-1 scroll-thin overflow-y-auto">
      {held && (
        <p className="border-b border-hair px-3.5 py-2.5 text-brake">
          It has {usd(account.inMarket)} in the market. You can change this once that is sold.
        </p>
      )}
      <ToggleGroup
        variant="pick"
        size="pick"
        spacing={0}
        orientation="vertical"
        aria-label="How it trades"
        className="w-full"
        value={[rules.strategy]}
        disabled={held}
        onValueChange={([kind]) => {
          if (kind) change({ strategy: kind });
        }}
      >
        {offered(view.options).map((kind) => {
          const { name, line } = wordsFor(kind, view.options);
          const { text, tone } = trackRecord(kind, live);
          const on = kind === rules.strategy;
          return (
            <ToggleGroupItem key={kind} value={kind}>
              <span className={cn("font-bold", on ? "text-primary" : "text-foreground")}>{name}</span>
              <span className="font-normal text-muted-foreground">{line}</span>
              <span className={cn("text-xs font-normal", TONES[tone])}>{text}</span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </div>
  );
}

function Rule({ form: { rules, shown, problem, type, settle }, field, fixed }: { readonly form: RulesForm; readonly field: FieldWords; readonly fixed: boolean }) {
  const { name, label, before, after, note } = field;
  return (
    <RuleField
      id={`rule-${name}`}
      label={label}
      before={before}
      after={after}
      value={shown(name)}
      note={fixed ? "Fixed when it was set up." : note(rules)}
      problem={problem(name)}
      disabled={fixed}
      whole={name === "silence" || name === "days"}
      onChange={(typed) => type(name, typed)}
      onBlur={() => settle(name)}
    />
  );
}

function Limits({ form, account }: PartProps) {
  const { live } = useOwner();
  const { rules, change } = form;
  return (
    <Panel title="Limits" note={live ? "written into the contract" : "held by a practice contract"} className="shrink-0">
      <PanelBody>
        <FieldGroup className="gap-3 [@media(max-height:800px)]:gap-1.5">
          {LIMIT_FIELDS.map((field) => <Rule key={field.name} form={form} field={field} fixed={account !== null && field.fixed === true} />)}
          {live && !account && (
            <>
              <Allow id="lending" label="May lend idle money on Blend" checked={rules.lending} onChange={(lending) => change({ lending })} />
              <Allow
                id="refinancing"
                label="May move a loan to a newer pool"
                checked={rules.lending && rules.refinancing}
                disabled={!rules.lending}
                onChange={(refinancing) => change({ refinancing })}
              />
            </>
          )}
        </FieldGroup>
      </PanelBody>
    </Panel>
  );
}

interface AllowProps {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

function Allow({ id, label, checked, disabled = false, onChange }: AllowProps) {
  return (
    <Field orientation="horizontal" data-disabled={disabled} className="justify-between">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </Field>
  );
}

function Money({ form, account }: PartProps) {
  const { view, live, wallet } = useOwner();
  const { show } = useTerminal();
  const { rules, shown, problem, type, settle } = form;
  const { deposit } = view.draft;
  return (
    <Panel title="Loss brake" note={<span className="text-brake">watched by the agent, can overshoot</span>} className="shrink-0">
      <PanelBody>
        <FieldGroup className="gap-3 [@media(max-height:800px)]:gap-1.5">
          <Rule form={form} field={BRAKE_FIELD} fixed={false} />
          {account ? (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-muted-foreground">{usd(account.worth)} is in the account.</span>
              <Button variant="link" size="inline" onClick={() => show("add")}>Add money</Button>
              <Button variant="link" size="inline" onClick={() => show("withdraw")}>Withdraw</Button>
            </p>
          ) : (
            <RuleField
              id="deposit"
              label="Deposit"
              before="$"
              value={shown("deposit")}
              note={
                wallet === 0 ? "Your wallet is empty. Take money out of another agent first."
                  : <>{wallet !== null && `Your ${live ? "" : "practice "}wallet has ${usd(wallet)}. `}{deposit < 3.03 && depositWords(deposit, rules)}</>
              }
              problem={problem("deposit")}
              onChange={(typed) => type("deposit", typed)}
              onBlur={() => settle("deposit")}
            />
          )}
        </FieldGroup>
      </PanelBody>
    </Panel>
  );
}

function ReviewPanel({ form: { rules, before, ready }, account }: PartProps) {
  const { store, view, live } = useOwner();
  const { state, busy, setup, draft, meta, options } = view;
  const { can, cannot } = reviewOf(rules, state?.now ?? Math.floor(Date.now() / 1_000));
  const changes = before ? changesIn(before, rules) : [];
  const restarts = account !== null && (account.needsYou || account.status === "stopped");
  const { name } = wordsFor(rules.strategy, options);

  return (
    <Panel title={account ? "Changes" : "Review"} note={account ? nameOf(account, options) : "before anything starts"}>
      <PanelBody className="flex scroll-thin flex-col gap-4 overflow-y-auto">
        {setup ? (
          <StartSteps run={setup} />
        ) : live && !state?.owner ? (
          <Connect />
        ) : (
          <>
            {account ? (
              <List title="You change" tone="text-title" sign="~" lines={changes.length > 0 ? changes : ["nothing yet"]} />
            ) : (
              <p className="text-title">&gt; start {name}, {usd(rules.limit)} max</p>
            )}
            <List title="It can" tone="text-gain" sign="+" lines={can} />
            <List title="It can’t" tone="text-line" sign="−" lines={cannot} />
            {!live && cannotPractise(rules.strategy) && (
              <Alert variant="destructive">
                <AlertTitle>{name} can’t trade in practice.</AlertTitle>
                <AlertDescription>{whyNotInPractice(rules.strategy)} It will check in, and wait.</AlertDescription>
              </Alert>
            )}
            {account ? (
              <Button
                variant="go"
                size="xl"
                disabled={!ready || busy !== null || (changes.length === 0 && !restarts)}
                onClick={async () => {
                  if (await store.save(account.id, rules)) go("dashboard");
                }}
              >
                {busy === "save" && <Spinner data-icon="inline-start" />}
                {restarts ? "SAVE AND START" : "SAVE THE CHANGES"}
              </Button>
            ) : (
              <Button
                variant="go"
                size="xl"
                disabled={!ready || busy !== null || !state}
                onClick={async () => {
                  if (await store.startSetup()) go("dashboard");
                }}
              >
                {draft.deposit > 0 ? `START AGENT WITH ${usd(draft.deposit)}` : "START AGENT WITH NO MONEY"}
              </Button>
            )}
            <p className="text-muted-foreground">
              {account
                ? restarts ? "Its brake counts from the money it has when it starts." : "The agent keeps trading. An open trade stays open."
                : `${draft.deposit > 0 ? "4 steps: make contract, deposit," : "3 steps: make contract,"} allow trading, start.`}
            </p>
            <Failure tasks={["save", "setup", "connect-demo", "connect-wallet"]} />
            {!account && meta?.ai.enabled && <p><WordsDialog /></p>}
          </>
        )}
      </PanelBody>
    </Panel>
  );
}

interface ListProps {
  readonly title: string;
  readonly tone: string;
  readonly sign: string;
  readonly lines: readonly string[];
}

function List({ title, tone, sign, lines }: ListProps) {
  return (
    <section>
      <h3 className={cn("mb-1 font-bold tracking-[0.09em] uppercase", tone)}>{title}</h3>
      <ul className="flex flex-col gap-0.5">
        {lines.map((line) => (
          <li key={line} className="flex gap-2">
            <span aria-hidden="true" className="text-muted-foreground">{sign}</span>
            <span className="text-pretty">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
