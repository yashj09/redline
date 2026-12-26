import { useEffect, useState } from "react";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { clash, readField, type FieldName } from "@/app/rule-fields";
import { depositProblem, NEW_DRAFT, readAmount, rulesOf, type Rules } from "@/app/rules";

export interface RulesForm {
  readonly rules: Rules;
  readonly before: Rules | null;
  /** What to show in a field, which is what was typed for as long as it is not a number yet. */
  readonly shown: (name: FieldName) => string;
  readonly problem: (name: FieldName) => string | null;
  readonly type: (name: FieldName, typed: string) => void;
  readonly settle: (name: FieldName) => void;
  readonly change: (change: Partial<Rules>) => void;
  readonly ready: boolean;
}

/** The rules on screen: those of a new agent, or those of one that exists. */
export function useRules(account: Account | null): RulesForm {
  const { store, view, wallet } = useOwner();
  const { draft, edit, busy } = view;
  const [typed, setTyped] = useState<Partial<Record<FieldName, string>>>({});
  const before = account && rulesOf(account);
  const rules: Rules = account && before ? (edit?.id === account.id ? edit.rules : before) : draft;

  // The usual deposit, or what the wallet has when that is less.
  useEffect(() => {
    if (!account && wallet !== null && wallet < NEW_DRAFT.deposit && draft.deposit === NEW_DRAFT.deposit && !busy) {
      store.setDraft({ deposit: wallet });
    }
  }, [account, wallet, draft.deposit, busy, store]);

  // An edit the owner walked away from must not be waiting for them later.
  useEffect(() => () => store.setEdit(null), [store, account?.id]);

  const change = (next: Partial<Rules>) => {
    if (account) store.setEdit({ id: account.id, rules: { ...rules, ...next } });
    else store.setDraft(next);
  };
  const read = (name: FieldName, text: string) => (name === "deposit" ? (readAmount(text) ?? "Type an amount, like 20 or 12.50.") : readField(name, text));
  const number = (name: FieldName) => (name === "deposit" ? draft.deposit : rules[name]);
  const clashing = clash(rules, account ? null : draft.deposit);
  const problem = (name: FieldName): string | null => {
    const text = typed[name];
    const value = text === undefined ? number(name) : read(name, text);
    if (typeof value === "string") return value;
    if (name === "deposit") return depositProblem(value, wallet);
    return clashing?.name === name ? clashing.why : null;
  };
  const names: readonly FieldName[] = ["limit", "leverage", "silence", "fee", "days", "brake", ...(account ? [] : (["deposit"] as const))];

  return {
    rules,
    before,
    shown: (name) => typed[name] ?? number(name).toLocaleString("en-US", ["leverage", "silence", "days"].includes(name) ? {} : { minimumFractionDigits: 2 }),
    problem,
    type: (name, text) => {
      setTyped({ ...typed, [name]: text });
      const value = read(name, text);
      if (typeof value === "string") return;
      if (name === "deposit") store.setDraft({ deposit: value });
      else change({ [name]: value });
    },
    settle: (name) => {
      if (problem(name) === null) setTyped({ ...typed, [name]: undefined });
    },
    change,
    ready: names.every((name) => problem(name) === null),
  };
}
