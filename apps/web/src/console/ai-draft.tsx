import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { draftMandateApi } from "@/lib/api";
import type { ConsoleAiMeta, DraftResponseView } from "@/lib/wire";
import { Block } from "./block";
import { describeDraft } from "./rules";
import { errorText } from "./use-console";

interface AiDraftProps {
  readonly ai: ConsoleAiMeta;
  readonly disabled: boolean;
  readonly onDraft: (draft: DraftResponseView) => void;
}

/** Fills the form from a sentence. The owner still reads every rule and signs. */
export function AiDraft({ ai, disabled, onDraft }: AiDraftProps) {
  const [prompt, setPrompt] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftResponseView | null>(null);
  const words = draft && describeDraft(draft);

  const submit = async () => {
    setDrafting(true);
    setError(null);
    try {
      const next = await draftMandateApi(prompt.trim());
      setDraft(next);
      onDraft(next);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setDrafting(false);
    }
  };

  return (
    <Block title="Say it in words" text="AI fills in the form below. It never trades and never signs.">
      <FieldGroup>
        <Field data-invalid={Boolean(error)} data-disabled={disabled || drafting}>
          <FieldLabel htmlFor="draft">Describe the rules you want</FieldLabel>
          <InputGroup>
            <InputGroupTextarea
              id="draft"
              rows={2}
              maxLength={2000}
              value={prompt}
              disabled={disabled || drafting}
              aria-invalid={Boolean(error)}
              placeholder="Protect my XLM loan with a 35 USDC deposit, trades up to 60 USDC, and 3x leverage."
              onChange={(event) => setPrompt(event.target.value)}
            />
            <InputGroupAddon align="block-end" className="justify-between">
              <InputGroupText>
                {ai.provider} {ai.model}
              </InputGroupText>
              <InputGroupButton
                variant="secondary"
                size="sm"
                disabled={disabled || drafting || prompt.trim() === ""}
                onClick={() => void submit()}
              >
                {drafting && <Spinner data-icon="inline-start" />}
                Draft the rules
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {error ? (
            <FieldError>{error}</FieldError>
          ) : (
            <FieldDescription>Read every rule before you create the account.</FieldDescription>
          )}
        </Field>
      </FieldGroup>
      {draft && words && (
        <Alert>
          <AlertTitle>The form below is filled in. Nothing has been created yet.</AlertTitle>
          <AlertDescription>
            From your words: {words.fromYou}. Left at the default: {words.defaults}. {draft.notes.join(" ")}
          </AlertDescription>
        </Alert>
      )}
    </Block>
  );
}
