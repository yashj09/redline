import { CheckIcon, CornerDownLeftIcon, XIcon } from "lucide-react";
import { ASKED_LIMIT, askProblem, askWords, type Ask } from "@/app/ask";
import { useOwner } from "@/app/context";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { usd } from "@/lib/money";
import { CHECKED_CONTRACT_URL, REFUSED_TX_URL } from "@/lib/proof";
import { cn } from "@/lib/utils";
import { ExplorerLink } from "@/terminal/links";
import { Panel, PanelBody } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";
import { useNow } from "@/terminal/use-store";
import { Meter } from "./meter-bar";

const TITLES = { refused: "Refused by the contract", fine: "Inside the limit", silent: "No answer" } as const;

/** The limit as a wall, the money against it, and a prompt that asks the deployed contract. */
export function LimitPanel() {
  const { view, live } = useOwner();
  const { ask, accounts: { current } } = view;
  const own = current?.limit ?? ASKED_LIMIT;
  // The prompt asks one public contract. While it does, the wall is that contract's, not the owner's.
  const limit = ask.kind === "none" ? own : ASKED_LIMIT;
  const inMarket = current?.inMarket ?? 0;
  const words = ask.kind === "answered" ? askWords(ask) : null;
  const refused = words?.tone === "refused";

  return (
    <Panel
      area="limit"
      refused={refused}
      title={ask.kind === "asking" ? "Asking the contract" : words ? TITLES[words.tone] : "Limit"}
      note={
        ask.kind === "answered" && ask.answer.kind !== "unavailable" ? <span>ledger {ask.answer.ledger}<span className="max-xl:hidden"> · {ask.answer.elapsedMs} ms</span></span>
          : ask.kind !== "none" ? "Stellar testnet"
            : live || own === ASKED_LIMIT ? "enforced by the contract" : "held by a practice contract"
      }
    >
      <PanelBody>
        <div className="flex items-baseline justify-between gap-3">
          <p className="flex items-baseline gap-2">
            <span className="text-figure">{usd(inMarket)}</span>
            <span className="whitespace-nowrap text-muted-foreground">in the market</span>
          </p>
          <p className="text-base font-bold whitespace-nowrap text-line">{usd(limit)} max</p>
        </div>
        <Meter limit={limit} held={inMarket} ask={ask} />
        <Prompt />
        <div data-slot="answer" aria-live="polite" className="mt-2 flex h-16 flex-col text-pretty">
          <Answer ask={ask} own={own} />
        </div>
      </PanelBody>
    </Panel>
  );
}

function Prompt() {
  const { typed, type, send } = useTerminal();
  const { ask } = useOwner().view;
  const problem = askProblem(typed);
  return (
    <form
      className="@container mt-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem) send();
      }}
    >
      <InputGroup className="overflow-hidden">
        <InputGroupAddon>
          <InputGroupText className="gap-0 pl-1">&gt; open long XLM $</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Dollars to ask the contract for"
          aria-invalid={typed !== "" && problem !== null}
          inputMode="decimal"
          autoComplete="off"
          className="px-0 pl-0.5! font-bold"
          value={typed}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.currentTarget.blur();
          }}
        />
        <InputGroupAddon align="inline-end" className="mr-0! h-full border-l py-0 pr-0">
          <InputGroupButton type="submit" variant="prompt" size="prompt" disabled={problem !== null || ask.kind === "asking"} title={problem ?? undefined}>
            <span>ASK<span className="hidden @min-[24rem]:inline"> THE CONTRACT</span></span>
            <CornerDownLeftIcon data-icon="inline-end" />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

function Answer({ ask, own }: { readonly ask: Ask; readonly own: number }) {
  const { send } = useTerminal();
  if (ask.kind === "none") {
    const Try = ({ amount }: { readonly amount: string }) => (
      <Button variant="link" size="inline" className="inline" onClick={() => send(amount)}>${amount}</Button>
    );
    return (
      <div className="text-muted-foreground">
        <p>
          {own === ASKED_LIMIT
            ? "Asks the real contract on Stellar testnet."
            : `Asks a real contract with a ${usd(ASKED_LIMIT)} limit. Yours is ${usd(own)}.`}
        </p>
        <p>Nothing is submitted. Try <Try amount="20.00" />, then <Try amount="20.01" />.</p>
      </div>
    );
  }
  if (ask.kind === "asking") return <Asking since={ask.since} amount={ask.amount} />;
  const { tone, title, lines } = askWords(ask);
  return (
    <>
      <p className={cn("flex items-center gap-1.5 font-bold", { refused: "text-line", fine: "text-gain", silent: "text-brake" }[tone])}>
        {tone === "refused" && <XIcon aria-hidden="true" className="size-3.5" strokeWidth={3} />}
        {tone === "fine" && <CheckIcon aria-hidden="true" className="size-3.5" strokeWidth={3} />}
        {title}
      </p>
      <p className="truncate text-muted-foreground max-md:whitespace-normal">{lines[0]} <span className="md:max-[1339px]:hidden">{lines.slice(1).join(" ")}</span></p>
      <p className="flex gap-4">
        {tone !== "silent" && <ExplorerLink href={CHECKED_CONTRACT_URL}>contract</ExplorerLink>}
        {tone !== "fine" && <ExplorerLink href={REFUSED_TX_URL}>{tone === "silent" ? "a $50 trade refused earlier" : "a submitted $50 trade"}</ExplorerLink>}
      </p>
    </>
  );
}

function Asking({ since, amount }: { readonly since: number; readonly amount: number }) {
  useNow(100);
  return (
    <div className="text-muted-foreground">
      <p>May the agent open {usd(amount)}?</p>
      <p>Waiting for Stellar testnet, {((Date.now() - since) / 1_000).toFixed(1)} s</p>
    </div>
  );
}
