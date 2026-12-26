import type { ReactNode } from "react";
import { RadioGroup, RadioGroupLine } from "@/components/ui/radio-group";
import { useOwner } from "../context";
import { Frame, LineLabels } from "../frame";
import { cannotPractise, GUARD, offered, wordsFor } from "../strategy-words";
import { heldBy } from "./held-by";

interface HowScreenProps {
  readonly limit: number;
  readonly strategy: string;
  readonly onStrategy: (strategy: string) => void;
  /** Why it cannot be changed right now. */
  readonly locked?: string | null;
  readonly step: ReactNode;
  readonly actions: ReactNode;
}

export function HowScreen({ limit, strategy, onStrategy, locked = null, step, actions }: HowScreenProps) {
  const { view, live } = useOwner();
  return (
    <Frame
      kind="list"
      wide
      title="Pick how it trades."
      sub={<p>{locked ?? "You can change this later. None of them can move your line."}</p>}
      band={<LineLabels limit={limit} right={heldBy(live)} />}
      field={null}
      side={
        <RadioGroup
          variant="lines"
          aria-label="How it trades"
          value={strategy}
          disabled={locked !== null}
          onValueChange={(next) => onStrategy(next as string)}
        >
          {offered(view.options, strategy === GUARD).map((kind) => {
            const { name, line } = wordsFor(kind, view.options);
            return (
              <RadioGroupLine key={kind} value={kind} title={name}>
                {line} {!live && cannotPractise(kind) && "It can\u2019t trade in practice, because it needs real payments between traders."}
              </RadioGroupLine>
            );
          })}
        </RadioGroup>
      }
      caption={
        <>
          <p className="text-note text-muted-foreground">{step}</p>
          <p className="text-note text-pretty">
            {live
              ? "So far, only \u201cFollow the trend\u201d and the loan guard have traded on testnet with the real contracts."
              : "So far, only \u201cFollow the trend\u201d has traded on testnet with the real contracts."}
          </p>
        </>
      }
      actions={actions}
    />
  );
}
