import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { usd } from "@/stage/money";
import { GoButton } from "../parts";
import { feeProblem, FINER_RULES, readFinerRule, type FinerRule, type Rules } from "../rules";

interface FinerRulesSheetProps {
  readonly rules: Rules;
  readonly deposit?: number;
  readonly live: boolean;
  /** The contract exists, so some rules can no longer change. */
  readonly made: boolean;
  readonly onSave: (change: Partial<Rules>) => void;
}

export function FinerRulesSheet({ rules, deposit, live, made, onSave }: FinerRulesSheetProps) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="link" size="inline" />}>Change</SheetTrigger>
      <SheetContent>
        <FinerRulesForm
          rules={rules}
          deposit={deposit}
          live={live}
          made={made}
          onSave={(change) => {
            onSave(change);
            setOpen(false);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}

function FinerRulesForm({ rules, deposit, live, made, onSave }: FinerRulesSheetProps) {
  const [typed, setTyped] = useState<Partial<Record<FinerRule["name"], string>>>({});
  const [lending, setLending] = useState(rules.lending);
  const [refinancing, setRefinancing] = useState(rules.refinancing);
  const changeable = FINER_RULES.filter(({ fixed }) => !made || !fixed);
  const readRule = (rule: FinerRule): number | string => {
    const text = typed[rule.name];
    const value = text === undefined ? rules[rule.name] : readFinerRule(rule, text);
    if (rule.name !== "fee" || typeof value === "string" || deposit === undefined) return value;
    return feeProblem(value, deposit) ?? value;
  };
  const read = Object.fromEntries(changeable.map((rule) => [rule.name, readRule(rule)]));
  const ready = Object.values(read).every((value) => typeof value === "number");

  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSave({ ...(read as Partial<Rules>), lending, refinancing: lending && refinancing });
      }}
    >
      <SheetHeader>
        <SheetTitle>Finer rules</SheetTitle>
        <SheetDescription>These are set for you. Most people leave them alone.</SheetDescription>
      </SheetHeader>
      <FieldGroup className="gap-0 divide-y border-b">
        {changeable.map((rule) => {
          const problem = typeof read[rule.name] === "string" ? String(read[rule.name]) : null;
          return (
            <Field key={rule.name} orientation="horizontal" className="items-center! justify-between gap-5 py-3" data-invalid={problem !== null}>
              <FieldContent>
                <FieldLabel htmlFor={`rule-${rule.name}`}>{rule.label}</FieldLabel>
                {problem && <FieldError id={`rule-${rule.name}-error`}>{problem}</FieldError>}
              </FieldContent>
              <InputGroup className="w-32 shrink-0">
                {rule.before && (
                  <InputGroupAddon>
                    <InputGroupText>{rule.before}</InputGroupText>
                  </InputGroupAddon>
                )}
                <InputGroupInput
                  id={`rule-${rule.name}`}
                  inputMode={rule.whole ? "numeric" : "decimal"}
                  autoComplete="off"
                  value={typed[rule.name] ?? rules[rule.name].toLocaleString("en-US")}
                  aria-invalid={problem !== null}
                  aria-describedby={problem ? `rule-${rule.name}-error` : undefined}
                  onChange={(event) => setTyped({ ...typed, [rule.name]: event.target.value })}
                />
                {rule.after && (
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>{rule.after}</InputGroupText>
                  </InputGroupAddon>
                )}
              </InputGroup>
            </Field>
          );
        })}
        {live && !made && (
          <>
            <LendingSwitch id="lending" label="May lend idle money on Blend" checked={lending} onChange={setLending} />
            <LendingSwitch
              id="refinancing"
              label="May move a loan to a newer pool"
              checked={lending && refinancing}
              disabled={!lending}
              onChange={setRefinancing}
            />
          </>
        )}
      </FieldGroup>
      <FieldDescription>
        {made
          ? `The silence it is allowed (${rules.silence} s) and the thank-you fee (${usd(rules.fee)}) were fixed when you set it up. The agent holds the brake itself, and the contract holds the rest.`
          : "The agent holds the brake itself. The contract holds everything else."}
      </FieldDescription>
      <SheetFooter>
        <GoButton type="submit" disabled={!ready}>
          Save
        </GoButton>
        <SheetClose render={<Button variant="link" size="inline" className="my-0" />}>Cancel</SheetClose>
      </SheetFooter>
    </form>
  );
}

interface LendingSwitchProps {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

function LendingSwitch({ id, label, checked, disabled = false, onChange }: LendingSwitchProps) {
  return (
    <Field orientation="horizontal" className="justify-between gap-5 py-3" data-disabled={disabled}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </Field>
  );
}
