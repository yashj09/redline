import { XIcon } from "lucide-react";
import { askProblem } from "@/app/ask";
import { useOwner } from "@/app/context";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { useTerminal } from "@/terminal/terminal-context";

/** Asks the deployed contract about any amount. It stands where the next step stood, until the contract says no or someone closes it. */
export function AskForm() {
  const { typed, type, send, edit } = useTerminal();
  const asking = useOwner().view.ask.kind === "asking";
  const problem = askProblem(typed);
  return (
    <form
      className="flex w-full items-end gap-3 max-lg:flex-wrap"
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem) send();
      }}
    >
      <InputGroup className="h-11 min-w-0 flex-1 lg:max-w-60">
        <InputGroupAddon>
          <InputGroupText className="gap-0 pl-1 whitespace-nowrap">buy XLM $</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          autoFocus
          aria-label="Dollars to ask the contract for"
          aria-invalid={typed !== "" && problem !== null}
          inputMode="decimal"
          autoComplete="off"
          variant="amount"
          className="px-0 pl-0.5!"
          value={typed}
          onFocus={(event) => event.target.select()}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") edit(false);
          }}
        />
      </InputGroup>
      <Button type="submit" size="xl" disabled={problem !== null || asking} title={problem ?? undefined}>
        {asking && <Spinner data-icon="inline-start" />}
        Ask the contract
      </Button>
      <div className="flex min-w-0 flex-col justify-between gap-0.5 max-lg:w-full lg:h-11">
        <p className="truncate text-xs leading-4 text-muted-foreground">{problem ?? "Try the limit, and one cent more"}</p>
        <div className="flex gap-1.5">
          {["20.00", "20.01"].map((amount) => (
            <Button key={amount} variant="test" size="test" disabled={asking} className="max-lg:flex-1" onClick={() => send(amount)}>${amount}</Button>
          ))}
          <Button variant="test" size="test" className="max-lg:flex-1" onClick={() => edit(false)}>
            <XIcon data-icon="inline-start" />
            Close
          </Button>
        </div>
      </div>
    </form>
  );
}
