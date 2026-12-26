import { useState } from "react";
import { CheckIcon, XIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { usd } from "@/stage/money";
import { useOwner } from "../context";
import { Frame, LineLabels } from "../frame";
import { AmountInput, GoButton } from "../parts";
import { go } from "../route";
import { feeProblem, readAmount } from "../rules";
import { SETUP_STEPS, type SetupRun, type SetupStep } from "../setup-run";
import { heldBy } from "./held-by";

const stepWords = (deposit: number): Readonly<Record<SetupStep, { readonly name: string; readonly line: string }>> => ({
  deploy: { name: "Make the contract", line: "Your rules go into it." },
  deposit: { name: `Put in ${usd(deposit)}`, line: "It moves from your wallet into the contract." },
  allow: { name: "Let it trade", line: "Only you can do this." },
  start: { name: "Start the agent", line: "It takes over from here." },
});

/** Honest progress: each line is one transaction, and says whether it happened. */
export function StartScreen({ run }: { readonly run: SetupRun }) {
  const { store, view, live } = useOwner();
  const { draft, done, step, failure } = run;
  const words = stepWords(draft.deposit);
  const signs = view.state?.owner?.kind === "wallet";
  const [typed, setTyped] = useState(String(draft.deposit));
  const amount = readAmount(typed);
  const problem = amount === null ? "Type an amount, like 20 or 12.50." : feeProblem(draft.fee, amount);
  const steps = SETUP_STEPS.filter((name) => name !== "deposit" || draft.deposit > 0 || step === name);

  const carryOn = async () => {
    if (await store.continueSetup()) go("home", { replace: true });
  };

  return (
    <Frame
      kind="list"
      wide
      title={failure ? "It stopped halfway." : "Setting it up."}
      sub={<p>{failure ? "What is done stays done. Nothing is sent twice." : live ? "Each step is one transaction on testnet." : "This only takes a moment."}</p>}
      band={<LineLabels limit={draft.limit} right={heldBy(live)} />}
      field={null}
      side={
        <ol className="grid auto-rows-fr divide-y">
          {steps.map((name) => {
            const finished = done.includes(name);
            const now = !finished && step === name;
            return (
              <li
                key={name}
                aria-current={now ? "step" : undefined}
                className={cn(
                  "grid content-center gap-x-(--gap) gap-y-1 py-3 md:grid-cols-[minmax(0,1fr)_var(--side)] md:items-center md:py-0",
                  !now && !finished && "text-muted-foreground",
                )}
              >
                <span className={cn("text-headline tracking-[-0.02em] font-stretch-[62%]", now && "font-stretch-[100%] max-md:font-stretch-[85%]")}>
                  {words[name].name}
                </span>
                <span className="flex items-center gap-2">
                  {finished && <CheckIcon aria-hidden="true" className="size-5" strokeWidth={3} />}
                  {now && (failure ? <XIcon aria-hidden="true" className="size-5" strokeWidth={3} /> : <Spinner />)}
                  {finished ? "Done" : now ? (failure ? "Not done" : signs && name !== "start" ? "Approve it in your wallet" : words[name].line) : words[name].line}
                </span>
              </li>
            );
          })}
        </ol>
      }
      caption={
        failure && (
          <>
            <Alert variant="destructive">
              <AlertTitle>{step ? `\u201c${words[step].name}\u201d didn\u2019t go through.` : "One step didn\u2019t go through."}</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
            {step === "deposit" && (
              <div className="max-md:mt-4">
                <AmountInput
                  id="setup-deposit"
                  label="Put in a different amount"
                  value={typed}
                  error={problem}
                  onChange={(text) => {
                    setTyped(text);
                    const next = readAmount(text);
                    if (next !== null) store.setSetupDeposit(next);
                  }}
                />
              </div>
            )}
          </>
        )
      }
      actions={
        failure ? (
          <>
            <GoButton disabled={view.busy !== null || (step === "deposit" && problem !== null)} onClick={() => void carryOn()}>
              Carry on from here
            </GoButton>
            <Button
              variant="link"
              size="inline"
              onClick={() => {
                store.forgetSetup();
                go(done.includes("deploy") ? "home" : "setup/money");
              }}
            >
              {done.includes("deploy") ? "Leave it for later" : "Change the setup"}
            </Button>
          </>
        ) : (
          <p className="py-4 text-muted-foreground">Keep this page open until it is done.</p>
        )
      }
    />
  );
}
