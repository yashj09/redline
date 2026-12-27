import { useState } from "react";
import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { useOwner } from "@/app/context";
import { go } from "@/app/route";
import { feeProblem, readAmount } from "@/app/rules";
import { SETUP_STEPS, type SetupRun, type SetupStep } from "@/app/setup-run";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { RuleField } from "./rule-field";

const names = (deposit: number): Readonly<Record<SetupStep, string>> => ({
  deploy: "Make the contract",
  deposit: `Put in ${usd(deposit)}`,
  allow: "Let it trade",
  start: "Start the agent",
});

/** Honest progress: each line is one step, and says whether it happened. */
export function StartSteps({ run }: { readonly run: SetupRun }) {
  const { store, view, live } = useOwner();
  const { draft, done, step, failure } = run;
  const words = names(draft.deposit);
  const signs = view.state?.owner?.kind === "wallet";
  const [typed, setTyped] = useState(draft.deposit.toFixed(2));
  const amount = readAmount(typed);
  const problem = amount === null ? "Type an amount, like 20 or 12.50." : feeProblem(draft.fee, amount);
  const steps = SETUP_STEPS.filter((name) => name !== "deposit" || draft.deposit > 0 || step === name);

  return (
    <div className="flex flex-col gap-4">
      <p>
        <b className="font-bold">{failure ? "It stopped halfway." : "Setting it up."}</b>{" "}
        <span className="text-muted-foreground">
          {failure ? "What is done stays done. Nothing is sent twice." : live ? "Each step is one transaction on testnet. Keep this page open." : "This only takes a moment."}
        </span>
      </p>
      <ol className="flex flex-col">
        {steps.map((name) => {
          const finished = done.includes(name);
          const now = !finished && step === name;
          return (
            <li key={name} aria-current={now ? "step" : undefined} className={cn("flex items-center gap-2.5 border-b border-hair py-2 [&_svg]:size-4", !finished && !now && "text-muted-foreground")}>
              {finished ? <CheckIcon aria-hidden="true" className="text-gain" />
                : now && failure ? <XIcon aria-hidden="true" className="text-brake" />
                  : now ? <Spinner /> : <MinusIcon aria-hidden="true" className="text-faint" />}
              <span className="flex-1">{words[name]}</span>
              <span className="text-muted-foreground">
                {finished ? "done" : now ? (failure ? "not done" : signs && name !== "start" ? "approve it in your wallet" : "now") : "next"}
              </span>
            </li>
          );
        })}
      </ol>
      {failure && (
        <>
          <Alert variant="destructive">
            <AlertTitle>
              {step ? `\u201c${words[step]}\u201d` : "One step"} {view.failure?.unknown ? "got no answer." : "didn\u2019t go through."}
            </AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
          {step === "deposit" && (
            <FieldGroup>
              <RuleField
                id="setup-deposit"
                label="Put in a different amount"
                before="$"
                note=""
                value={typed}
                problem={problem}
                onChange={(text) => {
                  setTyped(text);
                  const next = readAmount(text);
                  if (next !== null) store.setSetupDeposit(next);
                }}
              />
            </FieldGroup>
          )}
          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="go"
              size="lg"
              disabled={view.busy !== null || (step === "deposit" && problem !== null)}
              onClick={async () => {
                if (await store.continueSetup()) go("dashboard");
              }}
            >
              Carry on from here
            </Button>
            <Button variant="secondary" size="lg" disabled={view.busy !== null} onClick={store.forgetSetup}>
              {done.includes("deploy") ? "Leave it for later" : "Change the setup"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
