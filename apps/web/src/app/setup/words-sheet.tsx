import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { draftMandateApi } from "@/lib/api";
import type { DraftResponseView } from "@/lib/wire";
import { useOwner } from "../context";
import { plainError } from "../errors";
import { GoButton } from "../parts";
import { go } from "../route";
import { draftFromWords } from "../rules";
import { usd } from "@/stage/money";

/** AI fills in the setup from a sentence. It never trades and never signs. */
export function WordsSheet() {
  const { store, view, live, wallet } = useOwner();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<DraftResponseView | null>(null);
  const draft = answer && draftFromWords(answer);
  const ai = view.meta?.ai;

  const write = async () => {
    setWriting(true);
    setError(null);
    try {
      setAnswer(await draftMandateApi(prompt.trim()));
    } catch (failure) {
      setError(plainError(failure, { live, wallet }));
    } finally {
      setWriting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="link" size="inline" />}>Describe it in words instead</SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Say what you want.</SheetTitle>
          <SheetDescription>AI fills in the setup from your words. You read every rule before anything starts.</SheetDescription>
        </SheetHeader>
        <FieldGroup>
          <Field data-invalid={error !== null}>
            <FieldLabel htmlFor="words">Your rules, in your words</FieldLabel>
            <Textarea
              id="words"
              rows={4}
              maxLength={2000}
              value={prompt}
              disabled={writing}
              aria-invalid={error !== null}
              placeholder="Put in 30 dollars, never more than 15 in the market, and stop if it loses 1."
              onChange={(event) => setPrompt(event.target.value)}
            />
            {error ? <FieldError>{error}</FieldError> : ai && <FieldDescription>{`Written by ${ai.provider} ${ai.model}.`}</FieldDescription>}
          </Field>
        </FieldGroup>
        {draft && answer && (
          <Alert>
            <AlertTitle>
              A {usd(draft.limit)} line, {usd(draft.deposit)} in, and a brake at {usd(draft.brake)}.
            </AlertTitle>
            <AlertDescription>{answer.notes.join(" ") || "Everything you didn\u2019t mention is at its usual setting."}</AlertDescription>
          </Alert>
        )}
        <SheetFooter>
          {draft ? (
            <GoButton
              onClick={() => {
                store.setDraft(draft);
                setOpen(false);
                go("setup/review");
              }}
            >
              Read the rules
            </GoButton>
          ) : (
            <GoButton disabled={writing || prompt.trim() === ""} running={writing} onClick={() => void write()}>
              Fill it in
            </GoButton>
          )}
          <SheetClose render={<Button variant="link" size="inline" className="my-0" />}>Cancel</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
