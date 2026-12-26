import { useRef } from "react";
import { usd } from "@/stage/money";
import { useOwner } from "../context";
import { measure, useDrawing } from "../figures";
import { Frame, LineLabels } from "../frame";
import { ActionBar, Choice, Failure } from "../parts";

/** Live only, and only while nobody is connected. */
export function ConnectScreen() {
  const { store, view } = useOwner();
  const { busy, draft } = view;
  const field = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);

  useDrawing(({ draw }) => {
    const { left, width, height } = measure(field.current!);
    draw(figure.current, usd(draft.limit), { x: left, y: height + 2, width, height: height - 14 });
  });

  return (
    <Frame
      kind="choices"
      title="Whose money is it?"
      sub={<p>That wallet sets the rules, and it is the only place the money can go back to.</p>}
      band={<LineLabels limit={draft.limit} right="Held by a Stellar contract" />}
      fieldProps={{ ref: field }}
      field={<div ref={figure} aria-hidden="true" className="figure text-line" />}
      side={
        <>
          <p>
            <b className="font-[680]">This is Stellar testnet.</b> The contracts are real. The money is test money and has no
            value.
          </p>
          <Failure view={view} tasks={["connect-demo", "connect-wallet"]} />
        </>
      }
      actionsWide
      actions={
        <ActionBar layout="stack">
          <Choice
            lead
            disabled={busy !== null}
            running={busy === "connect-demo"}
            note={busy === "connect-demo" ? "Making it and borrowing the USDC. About 20 seconds." : "We make one now, with about 50 test USDC in it."}
            onClick={() => void store.connectDemo()}
          >
            Use a demo wallet
          </Choice>
          <Choice
            disabled={busy !== null}
            running={busy === "connect-wallet"}
            note="It needs testnet USDC, and some XLM for fees."
            onClick={() => void store.connectWallet()}
          >
            Connect your own wallet
          </Choice>
        </ActionBar>
      }
    />
  );
}
