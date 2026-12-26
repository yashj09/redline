import { useState } from "react";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { readLimit } from "@/app/rule-fields";
import { rulesOf } from "@/app/rules";
import { NO_ASK } from "@/app/ask";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/lib/money";
import { Meter } from "@/tabs/dashboard/meter-bar";
import { Failure } from "@/terminal/failure";
import { useTerminal } from "@/terminal/terminal-context";
import { AmountField } from "./amount-field";

/** Moves the most an agent can have in the market, while it runs. */
export function MoveLimit({ account }: { readonly account: Account }) {
  const { store, view, live } = useOwner();
  const { show } = useTerminal();
  const { id, limit: now, inMarket } = account;
  const [typed, setTyped] = useState(now.toFixed(2));
  const read = readLimit(typed);
  const limit = typeof read === "number" ? read : now;
  const problem = typeof read === "string" ? read : null;
  const restarts = account.needsYou || account.status === "stopped";
  const saving = view.busy === "save";

  const save = async () => {
    if (await store.save(id, { ...rulesOf(account), limit })) show(null);
  };
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem && limit !== now && !view.busy) void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Move limit</DialogTitle>
        <DialogDescription>The most your agent can have in the market. Past it, the {live ? "" : "practice "}contract says no.</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <AmountField
          id="new-limit"
          label="Limit"
          autoFocus
          value={typed}
          problem={problem}
          disabled={saving}
          help={
            inMarket > limit
              ? `It already has ${usd(inMarket)} in the market. That trade stays open. It just can\u2019t add to it.`
              : `A ${usd(limit)} trade can pass. ${usd(limit + 0.01)} is refused.`
          }
          onChange={setTyped}
        />
      </FieldGroup>
      <div>
        <Meter limit={limit} held={inMarket} ask={NO_ASK} />
      </div>
      {restarts && <p className="text-brake">Saving this also starts the agent again.</p>}
      <Failure tasks={["save"]} />
      <DialogFooter>
        <DialogClose render={<Button variant="secondary" size="lg" />}>Cancel</DialogClose>
        <Button type="submit" size="lg" disabled={problem !== null || limit === now || view.busy !== null}>
          {saving && <Spinner data-icon="inline-start" />}
          {limit === now ? `It is at ${usd(now)}` : `Move it to ${usd(limit)}${restarts ? " and start" : ""}`}
        </Button>
      </DialogFooter>
    </form>
  );
}
