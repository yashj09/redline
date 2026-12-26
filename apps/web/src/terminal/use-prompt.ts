import { useCallback, useEffect, useRef, useState } from "react";
import { askProblem, TOO_MUCH } from "@/app/ask";
import type { OwnerStore } from "@/app/owner-store";
import { readAmount } from "@/app/rules";

const TYPED = TOO_MUCH.toFixed(2);
const KEY_MS = 55;

/** The line that asks the contract. "Break the limit" types into it and sends it, so a visitor sees what is asked. */
export function usePrompt(store: OwnerStore) {
  const [typed, setTyped] = useState(TYPED);
  const latest = useRef(typed);
  latest.current = typed;
  const timer = useRef(0);

  const type = useCallback((text: string) => {
    clearTimeout(timer.current);
    setTyped(text);
  }, []);

  const send = useCallback((text?: string) => {
    if (text !== undefined) type(text);
    const asked = text ?? latest.current;
    const amount = readAmount(asked);
    if (amount !== null && askProblem(asked) === null) void store.ask(amount);
  }, [store, type]);

  const breakLimit = useCallback(() => {
    if (store.getView().ask.kind === "asking") return;
    store.dropAsk();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return send(TYPED);
    const press = (count: number) => {
      type(TYPED.slice(0, count));
      if (count === TYPED.length) send(TYPED);
      else timer.current = window.setTimeout(() => press(count + 1), KEY_MS);
    };
    press(1);
  }, [store, type, send]);

  useEffect(() => () => clearTimeout(timer.current), []);
  return { typed, type, send, breakLimit };
}
