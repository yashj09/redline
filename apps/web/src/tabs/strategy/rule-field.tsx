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

/** One rule on one line: its name, the number, and what the number does. */
export function RuleField({ id, label, value, before, after, note, problem = null, disabled = false, whole = false, onChange, onBlur }: RuleFieldProps) {
  return (
    <Field
      data-invalid={problem !== null}
      data-disabled={disabled}
      className="grid grid-cols-[minmax(0,1fr)_140px] items-center gap-x-5 gap-y-1 *:w-auto xl:grid-cols-[9.75rem_140px_minmax(0,1fr)]"
    >
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        {before && (
          <InputGroupAddon>
            <InputGroupText>{before}</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          className="font-bold"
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
      <div className="max-xl:col-span-full">
        {problem ? <FieldError id={`${id}-note`}>{problem}</FieldError> : <FieldDescription id={`${id}-note`}>{note}</FieldDescription>}
      </div>
    </Field>
  );
}
