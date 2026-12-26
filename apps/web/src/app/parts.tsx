import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { OwnerView, Task } from "./owner-store";
import type { Route } from "./route";

interface ActionBarProps extends React.ComponentProps<"div"> {
  /** `stack` is a column on a phone and a row elsewhere. */
  readonly layout?: "row" | "stack" | "column";
}

const LAYOUTS = {
  row: "flex-1 grid-flow-col auto-cols-fr",
  stack: "flex-1 md:grid-flow-col md:auto-cols-fr",
  column: "",
} as const;

/** A few choices in one block. The first is the one we suggest. */
export function ActionBar({ layout = "row", className, ...props }: ActionBarProps) {
  return (
    <div
      role="group"
      className={cn("grid shrink-0 gap-0.5 border-2 border-foreground bg-foreground", LAYOUTS[layout], className)}
      {...props}
    />
  );
}

interface ChoiceProps extends React.ComponentProps<typeof Button> {
  readonly lead?: boolean;
  readonly note?: React.ReactNode;
  readonly running?: boolean;
}

export function Choice({ lead = false, note, running = false, children, ...props }: ChoiceProps) {
  return (
    <Button size="bar" variant={lead ? "move-lead" : "move"} {...props}>
      <span className="flex items-center gap-2">
        {running && <Spinner data-icon="inline-start" />}
        {children}
      </span>
      {note && <span className="text-note font-[450] text-pretty">{note}</span>}
    </Button>
  );
}

export function GoButton({ running = false, children, ...props }: React.ComponentProps<typeof Button> & { readonly running?: boolean }) {
  return (
    <Button size="go" className="flex-1 md:min-w-52 lg:min-w-65 md:flex-none md:justify-start" {...props}>
      {running && <Spinner data-icon="inline-start" />}
      {children}
    </Button>
  );
}

export function RouteLink({ to, children, ...props }: Omit<React.ComponentProps<"a">, "href"> & { readonly to: Route }) {
  return (
    <a href={`#${to}`} className="link -my-2.5 py-2.5 font-semibold whitespace-nowrap" {...props}>
      {children}
    </a>
  );
}

interface AmountInputProps {
  readonly id: string;
  readonly label: React.ReactNode;
  readonly value: string;
  readonly before?: string;
  readonly after?: string;
  readonly help?: React.ReactNode;
  readonly error?: string | null;
  readonly disabled?: boolean;
  readonly size?: "default" | "lg";
  readonly inputMode?: "decimal" | "numeric";
  readonly children?: React.ReactNode;
  readonly onChange: (value: string) => void;
  readonly onBlur?: () => void;
}

export function AmountInput({
  id, label, value, before = "$", after, help, error, disabled = false, size = "lg", inputMode = "decimal", children, onChange, onBlur,
}: AmountInputProps) {
  const described = error ? `${id}-error` : help ? `${id}-help` : undefined;
  return (
    <Field data-invalid={Boolean(error)} data-disabled={disabled}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup size={size}>
        {before && (
          <InputGroupAddon>
            <InputGroupText>{before}</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          inputMode={inputMode}
          autoComplete="off"
          value={value}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={described}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        {after && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>{after}</InputGroupText>
          </InputGroupAddon>
        )}
        {children}
      </InputGroup>
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : (
        help && <FieldDescription id={`${id}-help`}>{help}</FieldDescription>
      )}
    </Field>
  );
}

/** What went wrong with one of these tasks, and what to do about it. */
export function Failure({ view, tasks }: { readonly view: OwnerView; readonly tasks: readonly Task[] }) {
  if (!view.failure || !tasks.includes(view.failure.task)) return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>That didn’t go through.</AlertTitle>
      <AlertDescription>{view.failure.text}</AlertDescription>
    </Alert>
  );
}
