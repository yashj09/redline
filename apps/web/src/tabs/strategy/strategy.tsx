import { useEffect, useState } from "react";
import { ArrowRightIcon, ChevronDownIcon, GaugeIcon, ShieldCheckIcon, WalletIcon } from "lucide-react";
import type { Account } from "@/app/account";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { BRAKE_FIELD, depositWords, LIMIT_FIELDS, type FieldWords } from "@/app/rule-fields";
import { offered, trackRecord, wordsFor } from "@/app/strategy-words";
import { whyNot } from "@/app/where";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { PageHead } from "@/terminal/page-head";
import { Panel, PanelBody, PanelPart } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";
import { PastRun } from "./past-run";
import { Review } from "./review";
import { RuleField } from "./rule-field";
import { useRules, type RulesForm } from "./use-rules";

const TONES = { gain: "text-gain", muted: "text-muted-foreground", brake: "text-brake" } as const;

/** Sets up a new agent, or changes the rules of the one on screen: pick, set, read, start. */
export default function Strategy() {
  const { store, view, live } = useOwner();
  const { state, busy, demo, accounts: { current }, setup, options } = view;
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
    <div className="flex h-full min-h-0 flex-col gap-4 max-lg:gap-2.5 short:gap-3">
      <PageHead
        title={account ? `Change ${nameOf(account, options)}` : live ? "Set up an agent" : "Set up a practice agent"}
        text={account ? "New rules count from its next trade." : "Choose how it trades and what the contract allows."}
      >
        {changeable && !setup && (
          <ToggleGroup
            variant="outline"
            spacing={0}
            aria-label="Which agent"
            value={[mode]}
            onValueChange={([next]) => {
              if (next) setChosen(next as "new" | "change");
            }}
          >
            <ToggleGroupItem value="new">New agent</ToggleGroupItem>
            <ToggleGroupItem value="change">Change {nameOf(changeable, options)}</ToggleGroupItem>
          </ToggleGroup>
        )}
      </PageHead>
      <div className="grid min-h-0 gap-4 max-lg:gap-2.5 lg:flex-1 lg:grid-cols-[minmax(0,24fr)_minmax(0,44fr)_minmax(0,32fr)] lg:max-xl:gap-3 short:gap-3">
        <Strategies form={form} account={account} />
        <RulesPanel form={form} account={account} />
        <Panel step="03" title={account ? "Review & save" : "Review & start"} className="max-lg:hidden">
          <PanelBody className="scroll-thin overflow-y-auto"><Review form={form} account={account} /></PanelBody>
        </Panel>
        <ReviewSheet form={form} account={account} />
      </div>
    </div>
  );
}

interface PartProps {
  readonly form: RulesForm;
  readonly account: Account | null;
}

function Strategies({ form: { rules, change }, account }: PartProps) {
  const { view, live } = useOwner();
  // A phone shows the one that is chosen, until someone wants another.
  const [all, setAll] = useState(false);
  const held = account !== null && account.inMarket > 0;
  return (
    <Panel
      step="01"
      title="Strategy"
      note={
        <Button variant="link" size="inline" className="lg:hidden" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Done" : "Change"}
          <ChevronDownIcon data-icon="inline-end" className={cn(all && "rotate-180")} />
        </Button>
      }
    >
      <div className="flex min-h-0 flex-1 scroll-thin flex-col overflow-y-auto">
        {held && (
          <p className="border-b border-hair px-4 py-2.5 text-xs text-pretty text-brake">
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
            setAll(false);
          }}
        >
          {offered(view.options).map((kind) => {
            const { name, line } = wordsFor(kind, view.options);
            const { text, tone } = trackRecord(kind, live);
            const on = kind === rules.strategy;
            return (
              <ToggleGroupItem key={kind} value={kind} className={cn(!on && !all && "max-lg:hidden")}>
                <span className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
                  <span aria-hidden="true" className={cn("size-3.5 rounded-full border", on ? "border-4 border-primary" : "border-input")} />
                  <span className={cn("text-base font-semibold", on ? "text-primary" : "text-foreground")}>{name}</span>
                  <span className={cn("col-start-2 font-normal text-soft", !on && "lg:hidden")}>{line}</span>
                  <span className={cn("col-start-2 text-xs font-normal", TONES[tone])}>{text}</span>
                </span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        <div className="flex-1" />
        <PastRun draft={{ ...rules, deposit: account ? Math.max(1, Math.round(account.worth)) : view.draft.deposit }} chart={all} />
      </div>
    </Panel>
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

/** What the contract holds, what only the agent holds itself to, and the money. Three things, kept apart. */
function RulesPanel({ form, account }: PartProps) {
  const { live } = useOwner();
  const { rules, change } = form;
  const [notes, setNotes] = useState(false);
  return (
    <Panel
      step="02"
      title="Set rules"
      data-notes={notes ? "on" : "off"}
      className="group/rules"
      note={
        <>
          <span className="max-lg:hidden">{live ? "Contract on testnet" : "Practice contract"}</span>
          <Button variant="link" size="inline" className="lg:hidden" aria-expanded={notes} onClick={() => setNotes(!notes)}>{notes ? "Hide how they work" : "How rules work"}</Button>
        </>
      }
    >
      <div className="min-h-0 flex-1 scroll-thin overflow-y-auto">
        <PanelPart title={<><ShieldCheckIcon aria-hidden="true" /> Contract limits</>}>
          <FieldGroup className="gap-0">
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
        </PanelPart>
        <PanelPart title={<span className="flex items-center gap-2 text-brake"><GaugeIcon aria-hidden="true" /> Agent loss brake</span>} note="not in the contract">
          <FieldGroup className="gap-0"><Rule form={form} field={BRAKE_FIELD} fixed={false} /></FieldGroup>
        </PanelPart>
        <PanelPart title={<><WalletIcon aria-hidden="true" /> Funding</>}><Funding form={form} account={account} /></PanelPart>
      </div>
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
    <Field orientation="horizontal" data-disabled={disabled} className="justify-between border-b border-hair py-2.5 last:border-b-0 short:py-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </Field>
  );
}

function Funding({ form, account }: PartProps) {
  const { view, live, wallet } = useOwner();
  const { show } = useTerminal();
  const { rules, shown, problem, type, settle } = form;
  const { deposit } = view.draft;
  if (account) {
    return (
      <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-soft">{usd(account.worth)} is in the account.</span>
        <Button variant="link" size="inline" onClick={() => show("add")}>Add money</Button>
        <Button variant="link" size="inline" onClick={() => show("withdraw")}>Withdraw</Button>
      </p>
    );
  }
  return (
    <FieldGroup className="gap-0">
      <RuleField
        id="deposit"
        label="Deposit"
        before="$"
        value={shown("deposit")}
        note={
          wallet === 0 ? "Your wallet is empty. Take money out of another agent first."
            : <>{wallet !== null && `${live ? "Your" : "Practice"} wallet has ${usd(wallet)}. `}{deposit < 3.03 && depositWords(deposit, rules)}</>
        }
        problem={problem("deposit")}
        onChange={(typed) => type("deposit", typed)}
        onBlur={() => settle("deposit")}
      />
    </FieldGroup>
  );
}

/** A phone has no third column, so the last step opens over the first two. */
function ReviewSheet({ form, account }: PartProps) {
  const { setup } = useOwner().view;
  return (
    <Dialog>
      <DialogTrigger render={<Button size="xl" disabled={!form.ready && !setup} className="w-full lg:hidden" />}>
        03 {setup ? "Go on with the setup" : account ? "Review changes" : "Review setup"}
        <ArrowRightIcon data-icon="inline-end" />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{account ? "Review & save" : "Review & start"}</DialogTitle>
          <DialogDescription>Read it before it starts.</DialogDescription>
        </DialogHeader>
        <Review form={form} account={account} />
      </DialogContent>
    </Dialog>
  );
}
