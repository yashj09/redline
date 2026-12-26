import { useEffect, useRef } from "react";
import { usd } from "@/stage/money";
import type { Account } from "./account";
import { attentionWords } from "./attention-words";
import { useCurrent, useOwner } from "./context";
import { heightAgainst, heightUnder, measure, useDrawing } from "./figures";
import { Frame, LineLabels } from "./frame";
import { fuseLeft } from "./fuse";
import { ActionBar, Choice, Failure, RouteLink } from "./parts";
import { go } from "./route";
import { heldBy } from "./setup/held-by";

/** Something happened that only the owner can decide about. */
export function Attention() {
  const { store, view, live } = useOwner();
  const current = useCurrent();
  const words = attentionWords(current);
  const { busy } = view;

  useEffect(() => {
    if (!words) go("home", { replace: true });
  }, [words]);
  if (!words) return null;

  const again = async () => {
    if (await store.again()) go("home");
  };
  const choices = [words.again, words.rules, words.out].filter(Boolean).length;
  return (
    <Frame
      kind={choices > 1 ? "choices" : "money"}
      over={current.inMarket > current.limit}
      title={words.title}
      sub={<p>{words.sub}</p>}
      band={<LineLabels limit={current.limit} right={heldBy(live)} />}
      field={current.status === "locked" && current.lost > 0 ? <LossFigure account={current} /> : <MoneyFigure account={current} />}
      floor={current.status === "quiet" && <Fuse account={current} speed={view.state?.clockSpeed ?? 1} />}
      side={
        <>
          <p>
            <b className="font-[680]">{words.lead}</b> {words.body}
          </p>
          <RouteLink to="history">See what happened</RouteLink>
          <Failure view={view} tasks={["again"]} />
        </>
      }
      actionsWide
      actions={
        <ActionBar layout="stack">
          {words.again && (
            <Choice lead disabled={busy !== null} running={busy === "again"} note={words.againNote} onClick={() => void again()}>
              {words.again}
            </Choice>
          )}
          {words.rules && (
            <Choice disabled={busy !== null} note="Move the line or the brake first." onClick={() => go("change")}>
              Change the rules
            </Choice>
          )}
          <Choice lead={!words.again} disabled={busy !== null} note={words.outNote} onClick={() => go("withdraw")}>
            {words.out}
          </Choice>
        </ActionBar>
      }
    />
  );
}

/** Burns down while the agent is silent, and stays empty once anyone may close the account. */
function Fuse({ account, speed }: { readonly account: Account; readonly speed: number }) {
  const line = useRef<HTMLElement>(null);
  useDrawing(({ now }) => line.current?.style.setProperty("--fuse", String(fuseLeft(account, speed, now))));
  return <i ref={line} className="inset-x-0" />;
}

function MoneyFigure({ account }: { readonly account: Account }) {
  const host = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);
  const trade = account.inMarket > 0;
  const shown = trade ? account.inMarket : account.worth;
  useDrawing(({ now, tweens, draw }) => {
    const { left, width, height } = measure(host.current!.parentElement!);
    const money = tweens.to(`money-${account.id}`, shown, 620, now);
    const tall = (trade ? heightAgainst : heightUnder)(money, account.limit, height);
    draw(figure.current, usd(money), { x: left, y: height + 2, width, height: tall });
  });
  return (
    <div ref={host} aria-hidden="true">
      <div ref={figure} className={trade ? "figure" : "figure text-muted-foreground"} />
    </div>
  );
}

/** The minus sign fills the left of the figure between these shares of its height. */
const MINUS = { from: 0.4, to: 0.62 };
const WORDS_GAP = 10;

/** Under the brake when there is room below the minus sign, and above the sign otherwise. */
function brakeWordsTop(brakeAt: number, figure: number, field: number, words: number): number {
  const below = brakeAt + WORDS_GAP;
  if (brakeAt >= figure * MINUS.to && below + words <= field) return below;
  return Math.max(WORDS_GAP, Math.min(brakeAt, figure * MINUS.from) - WORDS_GAP - words);
}

/** Losses the owner has watched fall once. Coming back to the page does not play them again. */
const fallen = new Set<string>();

/** The loss hangs from the line and grows down past the brake. What went past it is amber. */
function LossFigure({ account }: { readonly account: Account }) {
  const host = useRef<HTMLDivElement>(null);
  const [before, past] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const [beforeFigure, pastFigure] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const [brakeLine, brakeWords] = [useRef<HTMLDivElement>(null), useRef<HTMLParagraphElement>(null)];
  const { id, lost, brake } = account;

  useDrawing(({ now, tweens, draw }) => {
    const { left, width, height } = measure(host.current!.parentElement!);
    const key = `lost-${id}-${lost}`;
    if (!fallen.has(key)) tweens.snap(key, 0);
    fallen.add(key);
    const shown = tweens.to(key, lost, 900, now);
    const perDollar = (height * 0.93) / Math.max(lost, brake);
    const fit = { x: left, y: shown * perDollar, width, height: shown * perDollar };
    const brakeAt = brake * perDollar;
    draw(beforeFigure.current, `\u2212${usd(shown)}`, fit);
    draw(pastFigure.current, `\u2212${usd(shown)}`, fit);
    before.current!.style.clipPath = `inset(0 0 ${Math.max(0, height - brakeAt)}px 0)`;
    past.current!.style.clipPath = `inset(${brakeAt}px 0 0 0)`;
    brakeLine.current!.style.top = `${brakeAt}px`;
    brakeWords.current!.style.top = `${brakeWordsTop(brakeAt, shown * perDollar, height, brakeWords.current!.offsetHeight)}px`;
  });

  return (
    <div ref={host}>
      <div ref={before} className="frame-layer" aria-hidden="true">
        <div ref={beforeFigure} className="figure" />
      </div>
      <div ref={past} className="frame-layer text-brake" aria-hidden="true">
        <div ref={pastFigure} className="figure" />
      </div>
      <div ref={brakeLine} className="frame-brake rule-brake" aria-hidden="true" />
      <p ref={brakeWords} className="frame-brake-words">
        Its brake
        <br />
        {usd(brake)}
      </p>
    </div>
  );
}
