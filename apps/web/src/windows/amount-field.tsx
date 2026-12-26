import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";

interface AmountFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly before?: string;
  readonly after?: string;
  readonly help?: React.ReactNode;
  readonly problem?: string | null;
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
  readonly children?: React.ReactNode;
  readonly onChange: (typed: string) => void;
  readonly onBlur?: () => void;
}

/** An amount of money, with what it means below it. */
export function AmountField({
  id, label, value, before = "$", after, help, problem = null, disabled = false, autoFocus = false, children, onChange, onBlur,
}: AmountFieldProps) {
  return (
    <Field data-invalid={problem !== null} data-disabled={disabled}>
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
          inputMode="decimal"
          autoComplete="off"
          autoFocus={autoFocus}
          value={value}
          disabled={disabled}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-help`}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={onBlur}
        />
        {after && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{after}</InputGroupText>
          </InputGroupAddon>
        )}
        {children}
      </InputGroup>
      {problem ? <FieldError id={`${id}-help`}>{problem}</FieldError> : help && <FieldDescription id={`${id}-help`}>{help}</FieldDescription>}
    </Field>
  );
}
