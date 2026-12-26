import { Button } from "@/components/ui/button";
import { CHECKED_CONTRACT_URL, REFUSED_TX_URL } from "@/lib/proof";
import { LIMIT } from "./machine";
import { usd } from "./money";
import type { Answer as AnswerWords } from "./scene";

const TRIES = [LIMIT, LIMIT + 0.01] as const;

interface AnswerProps {
  readonly answer: AnswerWords;
}

export function Answer({ answer, children }: AnswerProps & { readonly children?: React.ReactNode }) {
  return (
    <div className="stage-answer">
      <h2>{answer.head}</h2>
      <div>
        <p>
          {answer.body}
          {answer.extra && <span className="max-[1200px]:hidden"> {answer.extra}</span>}
        </p>
        <div className="mt-1 flex flex-wrap gap-x-6 text-sm font-semibold sm:text-base">
          {answer.showContract && (
            <a className="link" href={CHECKED_CONTRACT_URL} target="_blank" rel="noopener">
              See the contract
            </a>
          )}
          {answer.showRefusedTx && (
            <a className="link" href={REFUSED_TX_URL} target="_blank" rel="noopener">
              See a submitted $50 trade fail
            </a>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/** The limit to the cent: the first is allowed, the second is not. */
export function Tries({ onTry, inline }: { readonly onTry: (amount: number) => void; readonly inline?: boolean }) {
  return (
    <div className={inline ? "flex gap-6" : "mt-2 flex gap-2.5"}>
      {TRIES.map((amount) => (
        <Button
          key={amount}
          variant={inline ? "link" : "outline"}
          size={inline ? "text" : "default"}
          onClick={() => onTry(amount)}
        >
          Try {usd(amount)}
        </Button>
      ))}
    </div>
  );
}
