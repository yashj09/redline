import { useEffect, useRef } from "react";
import { shortAddress } from "@/lib/wire";
import { usd } from "@/stage/money";
import { useOwner } from "./context";
import { measure, onPhone, useDrawing } from "./figures";
import { Frame, LineLabels } from "./frame";
import type { Payout } from "./owner-store";
import { GoButton, RouteLink } from "./parts";
import { go } from "./route";
import { heldBy } from "./setup/held-by";
import { TxLink } from "./tx-link";

export function Taken() {
  const { view } = useOwner();
  const { payout } = view;
  useEffect(() => {
    if (!payout) go("home", { replace: true });
  }, [payout]);
  return payout && <TakenScreen payout={payout} />;
}

/** The money, in the owner's hands. The number is what really arrived. */
function TakenScreen({ payout }: { readonly payout: Payout }) {
  const { store, view, live } = useOwner();
  const { amount, by, fee, sold, left, closed, loan, tx } = payout;
  const { accounts, state } = view;
  const wallet = state?.owner ? shortAddress(state.owner.address) : "yours";
  const field = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);

  useDrawing(({ draw }) => {
    const { left: x, width, height } = measure(field.current!);
    const pad = onPhone() ? 9 : 14;
    draw(figure.current, usd(amount), { x, y: height - pad, width: width - (onPhone() ? 0 : pad), height: height - pad * 2 });
  });

  return (
    <Frame
      title="Back to you."
      sub={<p>{usd(amount)} is in your wallet, <span className="whitespace-nowrap">{wallet}</span>.</p>}
      band={<LineLabels limit={accounts.current?.limit ?? 0} right={heldBy(live)} />}
      fieldProps={{ ref: field }}
      field={
        <div aria-hidden="true" className="absolute inset-0 bg-foreground text-background">
          <div ref={figure} className="figure" />
        </div>
      }
      side={
        <>
          <p>
            {by === "passer-by" && `A passer-by closed it, and got the ${usd(fee)} thank-you fee. `}
            {sold && "It sold the open trade first. "}
            <b className="font-[680]">
              {closed ? "The account is closed and the agent has stopped." : `${usd(left)} stays with the agent.`}
            </b>{" "}
            {!closed && "It carries on under the same line."}
            {loan === "repaid" && "The loan is repaid, and the XLM behind it is in your wallet too."}
            {loan === "open" && "Its loan is still open. The XLM behind it comes back once you repay that."}
          </p>
          <p className="text-note text-muted-foreground">
            <TxLink tx={tx} />
          </p>
        </>
      }
      actions={
        loan === "open" ? (
          <>
            <GoButton onClick={() => go("loan")}>See the loan</GoButton>
            <RouteLink to="home">Not now</RouteLink>
          </>
        ) : (
          <>
            <GoButton
              onClick={() => {
                if (closed) store.choose(null);
                go("home");
              }}
            >
              Done
            </GoButton>
            {closed && <RouteLink to="history">See what it did</RouteLink>}
          </>
        )
      }
    />
  );
}
