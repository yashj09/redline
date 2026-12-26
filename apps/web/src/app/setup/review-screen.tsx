import type { ReactNode } from "react";
import { shortUsd, usd } from "@/stage/money";
import { useOwner } from "../context";
import { Frame, LineLabels } from "../frame";
import { TRADE_SIZE, type Rules } from "../rules";
import { GUARD, wordsFor } from "../strategy-words";
import { FinerRulesSheet } from "./finer-rules-sheet";
import { heldBy } from "./held-by";

interface ReviewScreenProps {
  readonly rules: Rules;
  /** What is about to go in. Unknown for an agent that already exists. */
  readonly deposit?: number;
  readonly made: boolean;
  readonly onRules: (change: Partial<Rules>) => void;
  readonly actions: ReactNode;
  readonly notice?: ReactNode;
}

function endDate(now: number, days: number): string {
  return new Date((now + days * 86_400) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

function backing(leverage: number): string {
  return leverage > 1
    ? `For every $1 it puts behind a trade, it can have up to ${shortUsd(leverage)} in the market.`
    : "It never trades with borrowed money.";
}

/** The whole agreement on one page. */
export function ReviewScreen({ rules, deposit, made, onRules, actions, notice }: ReviewScreenProps) {
  const { view, live } = useOwner();
  const { limit, strategy, brake, leverage, silence, fee, days } = rules;
  const now = view.state?.now ?? Math.floor(Date.now() / 1000);
  const words = wordsFor(strategy, view.options);

  return (
    <Frame
      kind="promise"
      title="It can’t"
      sub={
        <ul className="flex flex-col gap-1.5 md:gap-2">
          <li>
            Have more than <b className="font-[680]">{usd(limit)}</b> in the market.
          </li>
          <li>Take your money out.</li>
          <li>Change these rules.</li>
        </ul>
      }
      band={<LineLabels limit={limit} right={heldBy(live)} />}
      field={<h2 className="text-headline">It can</h2>}
      side={
        <>
          <ul className="flex flex-col gap-1.5 md:gap-2">
            <li>
              {words.can} {strategy !== GUARD && `Each trade is ${shortUsd(Math.min(TRADE_SIZE, limit))}.`}
            </li>
            <li>
              Lose money. At a <b className="font-[680]">{usd(brake)}</b> loss it brakes and locks itself. A fast market can
              overshoot that.
            </li>
          </ul>
          <p>
            {backing(leverage)} If it goes silent for {silence} seconds, anyone can close it for you{fee > 0 && `, for a ${usd(fee)} thank-you fee`}. It ends on{" "}
            {endDate(now, days)}. <FinerRulesSheet rules={rules} deposit={deposit} live={live} made={made} onSave={onRules} />
          </p>
          {notice}
        </>
      }
      actions={actions}
    />
  );
}
