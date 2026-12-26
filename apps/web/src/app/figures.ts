import { useLayoutEffect, useRef, type RefObject } from "react";
import { FittedType, loadFigureFont, type Fit } from "@/stage/fitted-type";
import { Tweens } from "@/stage/tweens";

/** Shared by every screen, so an amount that stays on screen never jumps when the owner moves on. */
const tweens = new Tweens();
let type: FittedType | null = null;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

const MIN_HEIGHT = 3;
const MIN_WIDTH = 6;

export interface Pen {
  readonly now: number;
  readonly tweens: Tweens;
  /** Puts a figure's bottom-left corner at an exact place, at an exact size. */
  readonly draw: (node: HTMLElement | null | undefined, text: string, fit: Fit) => void;
  readonly calm: boolean;
}

/** The part of a field that money may fill. */
export interface FieldBox {
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly full: number;
}

export function measure(field: HTMLElement, { wide = false } = {}): FieldBox {
  const left = Number.parseFloat(getComputedStyle(field).paddingLeft);
  const right = wide || onPhone() ? left : 0;
  return { left, width: field.clientWidth - left - right, height: field.clientHeight, full: field.clientWidth };
}

const GAP_AT_LINE = 10;

/** Money stops just short of the line, however much of it there is. */
export const heightUnder = (money: number, limit: number, field: number): number =>
  Math.min(field - GAP_AT_LINE, (money / limit) * field);

/** How far money that is over the line stands out of it, past the line's own thickness. */
const POKE = { phone: { line: 30, least: 8, most: 18 }, wide: { line: 32, least: 12, most: 32 } };

/** Money in the market, against the line. The owner can move the line under an open trade, and then the trade stands out of it. */
export function heightAgainst(money: number, limit: number, field: number): number {
  if (money <= limit) return heightUnder(money, limit, field);
  const { line, least, most } = onPhone() ? POKE.phone : POKE.wide;
  const past = (money / limit - 1) * field - line;
  return field + line + Math.min(most, Math.max(least, past));
}

export const onPhone = (): boolean => innerWidth < 768;

/** Calls `paint` every frame while the screen is up. Each paint reads the newest state. */
export function useDrawing(paint: (pen: Pen) => void): void {
  const latest: RefObject<(pen: Pen) => void> = useRef(paint);
  latest.current = paint;

  useLayoutEffect(() => {
    let frame = 0;
    let stopped = false;
    const pen = (): Pen => ({
      now: performance.now(),
      tweens,
      calm: calm.matches,
      draw(node, text, fit) {
        if (!node) return;
        const visible = fit.height >= MIN_HEIGHT && fit.width >= MIN_WIDTH;
        type!.draw(node, text, visible ? fit : { ...fit, height: 0 });
      },
    });
    const loop = () => {
      tweens.calm = calm.matches;
      latest.current(pen());
      frame = requestAnimationFrame(loop);
    };
    if (type) loop();
    else {
      void loadFigureFont().then(() => {
        type ??= new FittedType();
        if (!stopped) loop();
      });
    }
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
    };
  }, []);
}
