import { useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import type { DraftResponseView } from "@/lib/wire";
import { ActionButton } from "./action-button";
import { AiDraft } from "./ai-draft";
import { AmountField } from "./amount-field";
import { Block } from "./block";
import {
  BRAKE_RULES,
  checkRules,
  CONTRACT_RULES,
  DEFAULT_RULES,
  DEPOSIT,
  retarget,
  rulesFromDraft,
  SAFETY_RULES,
  type RuleErrors,
  type RuleField,
  type RuleName,
} from "./rules";
import { StrategyPicker } from "./strategy-picker";
import type { ConsoleActions, NewAccount } from "./use-actions";
import type { ConsoleData } from "./use-console";

interface RulesTabProps {
  readonly data: ConsoleData;
  readonly actions: ConsoleActions;
  readonly live: boolean;
  readonly onCreated: () => void;
}

/** Your rules, a strategy, and one button to start. */
export function RulesTab({ data: { state, meta, options }, actions, live, onCreated }: RulesTabProps) {
  const [strategy, setStrategy] = useState("trend");
  const [values, setValues] = useState(DEFAULT_RULES);
  const [errors, setErrors] = useState<RuleErrors>({});
  const [lending, setLending] = useState(live);
  const [refinancing, setRefinancing] = useState(live);
  const [more, setMore] = useState(false);
  const busy = actions.busy !== null;
  const ready = Boolean(state?.owner) && options.length > 0 && !busy;

  const change = (name: RuleName, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors(({ [name]: _fixed, ...rest }) => rest);
  };
  const changeStrategy = (next: string) => {
    setValues((current) => retarget(current, strategy, next));
    setStrategy(next);
  };
  const applyDraft = (draft: DraftResponseView) => {
    const allowsLending = draft.limits.includeLending ?? lending;
    setStrategy(draft.strategyKind);
    setValues(rulesFromDraft(draft));
    setLending(allowsLending);
    setRefinancing(allowsLending && (draft.limits.includeRefinancer ?? refinancing));
    setErrors({});
  };

  const submit = async (create: (account: NewAccount) => Promise<boolean>, withDeposit: boolean) => {
    const checked = checkRules(values);
    setErrors(checked.ok ? {} : checked.errors);
    if (!checked.ok) return;
    const created = await create({
      strategyKind: strategy,
      deposit: withDeposit ? checked.deposit : null,
      limits: { ...checked.limits, includeLending: lending, includeRefinancer: lending && refinancing },
    });
    if (created) onCreated();
  };

  const field = (rule: RuleField) => (
    <AmountField
      key={rule.name}
      id={`rule-${rule.name}`}
      label={rule.label}
      unit={rule.unit}
      help={rule.help}
      value={values[rule.name]}
      error={errors[rule.name]}
      disabled={busy}
      onChange={(value) => change(rule.name, value)}
    />
  );
  const fields = (rules: readonly RuleField[]) => (
    <FieldGroup className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{rules.map(field)}</FieldGroup>
  );
  const hiddenError = [...SAFETY_RULES, ...BRAKE_RULES].some(({ name }) => errors[name]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit(live ? actions.createAccount : actions.createAndStart, true);
      }}
    >
      {meta?.ai.enabled && <AiDraft ai={meta.ai} disabled={busy} onDraft={applyDraft} />}

      <Block title="The strategy" text="It decides when to trade. It can never change your rules.">
        <Field data-disabled={busy}>
          <FieldLabel htmlFor="rule-strategy">Strategy</FieldLabel>
          <StrategyPicker
            id="rule-strategy"
            options={options}
            value={strategy}
            disabled={busy || options.length === 0}
            onChange={changeStrategy}
          />
          <FieldDescription>{options.find(({ id }) => id === strategy)?.description}</FieldDescription>
        </Field>
      </Block>

      <Block title="Your limits" text="Held by the contract. The agent cannot get past them.">
        {fields([...CONTRACT_RULES, DEPOSIT])}
      </Block>

      <Collapsible className="border-t-2 border-foreground" open={more || hiddenError} onOpenChange={setMore}>
        <CollapsibleTrigger render={<Button type="button" variant="link" size="text" className="my-3" />}>
          {more || hiddenError ? "Hide" : "Show"} brakes, check-ins{live ? ", lending" : ""} and expiry
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Block title="The agent’s brakes" text="Checked by the agent, not the contract. Fast markets can overshoot them.">
            {fields(BRAKE_RULES)}
          </Block>
          <Block title="If the agent goes quiet" text="Held by the contract.">
            {fields(SAFETY_RULES)}
          </Block>
          {live && (
            <Block title="Lending" text="Which Blend contracts this account may use.">
              <FieldGroup>
                <Field orientation="horizontal" data-disabled={busy}>
                  <FieldContent>
                    <FieldLabel htmlFor="rule-lending">Allow lending pools</FieldLabel>
                    <FieldDescription>Idle USDC can earn interest, and the account can hold an XLM loan.</FieldDescription>
                  </FieldContent>
                  <Switch
                    id="rule-lending"
                    checked={lending}
                    disabled={busy}
                    onCheckedChange={(on) => {
                      setLending(on);
                      if (!on) setRefinancing(false);
                    }}
                  />
                </Field>
                <Field orientation="horizontal" data-disabled={busy || !lending}>
                  <FieldContent>
                    <FieldLabel htmlFor="rule-refinancing">Allow refinancing</FieldLabel>
                    <FieldDescription>Moves a loan from Blend V2 to V2.1 in one transaction.</FieldDescription>
                  </FieldContent>
                  <Switch
                    id="rule-refinancing"
                    checked={lending && refinancing}
                    disabled={busy || !lending}
                    onCheckedChange={setRefinancing}
                  />
                </Field>
              </FieldGroup>
            </Block>
          )}
        </CollapsibleContent>
      </Collapsible>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t-2 border-foreground py-7">
        <ActionButton type="submit" size="lg" disabled={!ready} running={actions.busy === "create"}>
          {live ? "Create and deposit" : "Start the agent with these rules"}
        </ActionButton>
        {live && (
          <ActionButton
            size="lg"
            variant="outline"
            disabled={!ready}
            onClick={() => void submit(actions.createAccount, false)}
          >
            Create without a deposit
          </ActionButton>
        )}
        <p className="max-w-md text-muted-foreground">
          {live
            ? state?.owner
              ? "This sends real testnet transactions. A new account starts locked until you let it trade."
              : "Connect an owner above first."
            : "Opens a second practice account next to the one on the stage. Both follow the same scripted price."}
        </p>
      </div>
    </form>
  );
}
