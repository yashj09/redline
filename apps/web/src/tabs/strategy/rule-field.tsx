import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";

interface RuleFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly before?: string;
  readonly after?: string;
  readonly note: React.ReactNode;
  readonly problem?: string | null;
  readonly disabled?: boolean;
  readonly whole?: boolean;
  readonly onChange: (typed: string) => void;
  readonly onBlur?: () => void;
}

/** One rule on one line: its name with what it does, and the number. */
export function RuleField({ id, label, value, before, after, note, problem = null, disabled = false, whole = false, onChange, onBlur }: RuleFieldProps) {
  return (
    <Field
      data-invalid={problem !== null}
      data-disabled={disabled}
      className="grid grid-cols-[minmax(0,1fr)_7.875rem] items-center gap-x-4 gap-y-0 border-b border-hair py-2.5 *:w-auto last:border-b-0 max-lg:grid-cols-[minmax(0,1fr)_6.75rem] max-lg:py-1 short:py-1.5"
    >
      <div className="flex min-w-0 flex-col gap-0.5 *:w-auto">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {problem ? <FieldError id={`${id}-note`}>{problem}</FieldError> : <FieldDescription id={`${id}-note`} className="max-lg:group-data-[notes=off]/rules:hidden">{note}</FieldDescription>}
      </div>
      <InputGroup className="h-10 short:h-9">
        {before && (
          <InputGroupAddon>
            <InputGroupText>{before}</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          variant="amount"
          inputMode={whole ? "numeric" : "decimal"}
          autoComplete="off"
          value={value}
          disabled={disabled}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-note`}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        {after && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{after}</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>
    </Field>
  );
}
