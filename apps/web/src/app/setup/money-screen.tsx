import { useRef, useState, type ReactNode } from "react";
import { shortAddress } from "@/lib/wire";
import { shortUsd, usd } from "@/stage/money";
import { useOwner } from "../context";
import { heightUnder, measure, useDrawing } from "../figures";
import { Frame, LineLabels } from "../frame";
import { AmountInput } from "../parts";
import { depositProblem, LEAST_TO_TRADE, readAmount, type Draft } from "../rules";
import { heldBy } from "./held-by";

interface MoneyScreenProps {
  readonly title: string;
  readonly limit: number;
  readonly leverage: Draft["leverage"];
  /** Already in the account. */
  readonly worth?: number;
  readonly amount: number;
  readonly onAmount: (amount: number) => void;
  readonly step?: ReactNode;
  readonly notice?: ReactNode;
  readonly actions: (ready: boolean) => ReactNode;
}

function depositWords(deposit: number, limit: number, leverage: number): string {
  if (deposit < LEAST_TO_TRADE) return `That is too little to trade with. It needs about ${usd(LEAST_TO_TRADE)}.`;
  if (deposit > limit) return `At most ${usd(limit)} of it can be in the market at once. The rest waits.`;
  if (deposit === limit) return "All of it fits under your line.";
  const reach = Math.min(limit, deposit * leverage);
  return reach > deposit
    ? `It can borrow to put up to ${usd(reach)} in the market.`
    : "All of it can be in the market.";
}

export function MoneyScreen({ title, limit, leverage, worth = 0, amount, onAmount, step, notice, actions }: MoneyScreenProps) {
  const { view, live, wallet } = useOwner();
  const [typed, setTyped] = useState<string | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);
  const read = typed === null ? amount : readAmount(typed);
  const problem = depositProblem(read, wallet);
  const { state } = view;

  useDrawing(({ now, tweens, draw }) => {
    const { left, width, height } = measure(field.current!);
    const under = Math.min(worth + amount, limit);
    const shown = tweens.to("deposit", under, 260, now);
    draw(figure.current, usd(shown), { x: left, y: height + 1, width, height: heightUnder(shown, limit, height) });
  });

  const from = live
    ? `From ${state?.owner ? shortAddress(state.owner.address) : "your wallet"}.`
    : "From your practice wallet.";
  return (
    <Frame
      title={title}
      sub={
        <p>
          {from} {wallet !== null && `It has ${usd(wallet)}, and only`}
          {wallet === null && "Only"} you can take it back out.
        </p>
      }
      band={<LineLabels limit={limit} right={heldBy(live)} />}
      fieldProps={{ ref: field }}
      field={<div ref={figure} aria-hidden="true" className="figure" />}
      side={
        <>
          <AmountInput
            id="deposit"
            label="Amount"
            value={typed ?? shortUsd(amount).slice(1)}
            error={problem}
            onChange={(text) => {
              setTyped(text);
              const next = readAmount(text);
              if (next !== null) onAmount(next);
            }}
            onBlur={() => { if (!problem) setTyped(null); }}
          />
          {!problem && (
            <p>
              {wallet === 0
                ? "Your wallet is empty. Take money out of another agent first, and come back."
                : depositWords(worth + amount, limit, leverage)}
            </p>
          )}
          {notice}
        </>
      }
      caption={step && <p className="text-note text-muted-foreground">{step}</p>}
      actions={actions(problem === null)}
    />
  );
}
