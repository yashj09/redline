import { nameOf, waitsForOwner } from "@/app/account-words";
import type { Account } from "@/app/account";
import { attentionWords } from "@/app/attention-words";
import { useOwner } from "@/app/context";
import { go } from "@/app/route";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { ContractId } from "@/lib/wire";
import { useTerminal } from "./terminal-context";

/** What an agent needs its owner to decide, with the ways to decide it beside it. */
export function Needs({ account }: { readonly account: Account }) {
  const { store, view } = useOwner();
  const { show } = useTerminal();
  const words = attentionWords(account);
  if (!words) return null;
  const { title, sub, lead, body, again, rules, out } = words;
  // Only these say something in their second half that the panels below do not.
  const more = account.status === "error" || account.status === "closing-only" ? ` ${lead} ${body}` : "";
  const busy = view.busy !== null;
  return (
    <Alert variant="banner" className="md:mx-3.5 md:w-auto">
      <div className="flex min-w-0 flex-col gap-1">
        <AlertTitle><h1>{title}</h1></AlertTitle>
        <AlertDescription>{sub}{more}</AlertDescription>
        <Agents />
      </div>
      <AlertAction>
        {again && (
          <Button variant="next" size="lg" disabled={busy} onClick={() => void store.again()}>
            {view.busy === "again" && <Spinner data-icon="inline-start" />}
            {again}
          </Button>
        )}
        {rules && <Button variant="secondary" size="lg" disabled={busy} onClick={() => go("strategy")}>Change the rules</Button>}
        <Button variant={again ? "secondary" : "next"} size="lg" disabled={busy} onClick={() => show("withdraw")}>{out}</Button>
      </AlertAction>
    </Alert>
  );
}

/** Only with more than one agent. Each says what it holds, and whether it waits for its owner. */
export function Agents() {
  const { store, view } = useOwner();
  const { open, current, owing } = view.accounts;
  const listed = [...open, ...owing, ...(current && current.status === "closed" && !owing.includes(current) ? [current] : [])];
  if (listed.length < 2 || !current) return null;
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      aria-label="Your agents"
      value={[current.id]}
      className="max-w-full scroll-thin overflow-x-auto p-0.5"
      onValueChange={([id]) => {
        if (id) store.choose(id as ContractId);
      }}
    >
      {listed.map((account) => {
        const waits = waitsForOwner(account) || account.status === "closed";
        return (
          <ToggleGroupItem key={account.id} value={account.id}>
            <span aria-hidden="true" className={cn("text-[0.5rem]", waits ? "text-brake" : "text-gain")}>●</span>
            {nameOf(account, view.options)}
            <span className="font-normal">
              {account.status === "closed" ? (account.row.lending.loan ? "loan still open" : "closed") : usd(account.worth)}
              {waits && account.status !== "closed" && <span className="text-brake"> needs you</span>}
            </span>
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}
