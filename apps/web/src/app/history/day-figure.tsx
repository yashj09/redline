import { useRef } from "react";
import { shortUsd, usd } from "@/stage/money";
import { measure, onPhone, useDrawing, type FieldBox } from "../figures";
import type { Day } from "./history";

const CENTS_FROM = 1.7;
/** A number narrower than this share of its height is squeezed past reading, so the trade is a plain block. */
const READABLE = 0.62;
const LONGEST_NUMBER = 3;
const MIN_BLOCK = 2;
/** Refusals drawn as numbers. The line says how many there were in all. */
const MOST_ASKS = 3;

const timeScale = ({ from, to }: Day, { left, width }: Pick<FieldBox, "left" | "width">) => {
  const span = Math.max(60, to - from);
  return (at: number) => left + (Math.min(Math.max(at, from), to) - from) * (width / span);
};

/** The headline owns the left of the page, so an ask never stands further left than this share of the width. */
const asksFrom = (): number => (onPhone() ? 0.62 : 0.5);
const askWidth = (): number => (onPhone() ? 62 : 150);

const askLeft = (at: number, { left, width }: Pick<FieldBox, "left" | "width">, right: number): number =>
  Math.max(left + width * asksFrom(), Math.min(at, right - askWidth()));

interface DayFigureProps {
  readonly day: Day;
  readonly limit: number;
}

/** One day under the line: each trade as wide as it lasted and as tall as its size. */
export function DayFigure({ day, limit }: DayFigureProps) {
  const host = useRef<HTMLDivElement>(null);
  useDrawing(({ draw }) => {
    const box = measure(host.current!.parentElement!, { wide: true });
    const x = timeScale(day, box);
    day.trades.forEach(({ from, to, amount }, i) => {
      const nodes = host.current!.children[i] as HTMLElement | undefined;
      const [block, figure] = [nodes?.children[0] as HTMLElement, nodes?.children[1] as HTMLElement];
      if (!block || !figure) return;
      const left = x(from);
      const width = Math.max(MIN_BLOCK, x(to ?? day.to) - left);
      const height = Math.min(1, amount / limit) * box.height;
      const text = width / height > CENTS_FROM ? usd(amount) : shortUsd(amount);
      const readable = text.length <= LONGEST_NUMBER + 3 && width / height > READABLE * (text.length / LONGEST_NUMBER);
      Object.assign(block.style, {
        display: readable ? "none" : "block",
        left: `${left}px`,
        width: `${Math.max(MIN_BLOCK, width - (width > 6 ? 1 : 0))}px`,
        height: `${height}px`,
      });
      draw(figure, text, { x: left, y: box.height + 2, width, height: readable ? height + 2 : 0 });
    });
  });
  return (
    <div ref={host} aria-hidden="true">
      {day.trades.map(({ from, side }) => (
        <div key={`${side}-${from}`}>
          <i className="absolute bottom-0 bg-foreground" />
          <div className="figure" />
        </div>
      ))}
      {day.trades.length === 0 && !day.entries.some(({ kind }) => kind === "trade") && <p className="frame-still">No trades</p>}
    </div>
  );
}

/** What was asked for past the line, standing on it. */
export function DayAsks({ day }: { readonly day: Day }) {
  const host = useRef<HTMLDivElement>(null);
  const drawn = day.refused.slice(-MOST_ASKS);
  useDrawing(({ draw }) => {
    const zone = host.current!.parentElement!;
    const left = Number.parseFloat(getComputedStyle(zone.parentElement!).paddingLeft);
    const width = zone.clientWidth - 2 * left;
    const x = timeScale(day, { left, width });
    const each = askWidth();
    let right = left + width;
    [...drawn].reverse().forEach(({ at, amount }, i) => {
      const from = askLeft(x(at), { left, width }, right);
      const fits = from + each <= right;
      const height = fits ? zone.clientHeight * (onPhone() ? 0.5 : 0.74) : 0;
      draw(host.current!.children[i] as HTMLElement, shortUsd(amount), { x: from, y: zone.clientHeight + 1, width: each, height });
      right = from - 12;
    });
  });
  return (
    <div ref={host}>
      {drawn.map(({ at }, i) => <div key={`${at}-${i}`} className="figure figure-ask" />)}
    </div>
  );
}

/** Counts the refusals, under the newest one. */
export function RefusedMarks({ day }: { readonly day: Day }) {
  const host = useRef<HTMLDivElement>(null);
  useDrawing(() => {
    const band = host.current!.parentElement!.parentElement!;
    const left = (band.firstElementChild as HTMLElement).offsetLeft;
    const box = { left, width: band.clientWidth - 2 * left };
    const newest = day.refused.at(-1);
    if (!newest) return;
    host.current!.style.transform = `translateX(${askLeft(timeScale(day, box)(newest.at), box, left + box.width)}px)`;
  });
  return (
    <span className="left-0">
      <span ref={host} className="flex h-full items-center">
        {day.refused.length > 0 && (day.refused.length === 1 ? "Refused" : `Refused ${day.refused.length}x`)}
      </span>
    </span>
  );
}
