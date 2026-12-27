import { useEffect, useRef } from "react";
import { nameOf, waitsForOwner } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { ContractId } from "@/lib/wire";

/** Which of several agents the terminal shows. Each says what it holds, and whether it waits for its owner. */
export function Agents() {
  const { store, view } = useOwner();
  const { open, current, owing } = view.accounts;
  const listed = [...open, ...owing, ...(current && current.status === "closed" && !owing.includes(current) ? [current] : [])];
  const shown = current?.id;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shown]);
  if (!current) return null;
  return (
    <ToggleGroup
      ref={strip}
      variant="outline"
      size="xs"
      aria-label="Your agents"
      value={[current.id]}
      className="min-w-0 scroll-thin overflow-x-auto p-0.5"
      onValueChange={([id]) => {
        if (id) store.choose(id as ContractId);
      }}
    >
      {listed.map((account) => {
        const waits = waitsForOwner(account) || account.status === "closed";
        return (
          <ToggleGroupItem key={account.id} value={account.id}>
            <span aria-hidden="true" className={cn("size-1.5 rounded-full", waits ? "bg-brake" : "bg-gain")} />
            {nameOf(account, view.options)}
            <span className={cn("font-normal", waits && account.status !== "closed" && "text-brake")}>
              {account.status === "closed" ? (account.row.lending.loan ? "loan still open" : "closed") : waits ? "needs you" : usd(account.worth)}
            </span>
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}
