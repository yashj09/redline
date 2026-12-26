import { useState } from "react";
import { useOwner } from "@/app/context";
import { plainError } from "@/app/errors";
import { draftFromWords } from "@/app/rules";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { draftMandateApi } from "@/lib/api";
import { usd } from "@/lib/money";
import type { DraftResponseView } from "@/lib/wire";

/** AI fills in the rules from a sentence. It never trades and never signs. */
export function WordsDialog() {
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="link" size="inline" />}>Describe it in words</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Say what you want</DialogTitle>
          <DialogDescription>AI fills in the rules from your words. You read every rule before anything starts.</DialogDescription>
        </DialogHeader>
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
            <AlertTitle>A {usd(draft.limit)} limit, {usd(draft.deposit)} in, and a brake at {usd(draft.brake)}.</AlertTitle>
            <AlertDescription>{answer.notes.join(" ") || "Everything you didn\u2019t mention is at its usual setting."}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="secondary" />}>Cancel</DialogClose>
          {draft ? (
            <Button
              onClick={() => {
                store.setDraft(draft);
                setOpen(false);
              }}
            >
              Use these rules
            </Button>
          ) : (
            <Button disabled={writing || prompt.trim() === ""} onClick={() => void write()}>
              {writing && <Spinner data-icon="inline-start" />}
              Fill it in
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
