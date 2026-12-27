import { useCallback, useEffect, useRef, useState } from "react";
import { askProblem, TOO_MUCH } from "@/app/ask";
import type { OwnerStore } from "@/app/owner-store";
import type { OwnerView } from "@/app/owner-view";
import { readAmount } from "@/app/rules";

const TYPED = TOO_MUCH.toFixed(2);

/** The amount someone asks the contract about. The field for it opens in the status panel, in place of the next step. */
export function usePrompt(store: OwnerStore, ask: OwnerView["ask"]) {
  const [typed, type] = useState(TYPED);
  const [editing, edit] = useState(false);
  const latest = useRef(typed);
  latest.current = typed;

  const send = useCallback((text?: string) => {
    if (text !== undefined) type(text);
    const asked = text ?? latest.current;
    const amount = readAmount(asked);
    if (amount !== null && askProblem(asked) === null) void store.ask(amount);
  }, [store]);

  // Once the contract has said no, there is a next step to show again.
  const refused = ask.kind === "answered" && ask.answer.kind === "refused";
  useEffect(() => {
    if (refused) edit(false);
  }, [refused, ask]);
  return { typed, type, send, editing, edit };
}
