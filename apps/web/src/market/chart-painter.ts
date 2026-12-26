import { clockTime } from "../lib/time";
import { AXIS, pricesIn, scaleOf, viewOf, type ChartData, type Range, type View } from "./chart-layout";

/** The chart draws on a canvas, so it reads its colours from the theme once. */
interface Inks {
  readonly hair: string;
  readonly text: string;
  readonly strong: string;
  readonly up: string;
  readonly down: string;
  readonly script: string;
  readonly mark: string;
  readonly on: string;
}

export interface Pointer {
  readonly x: number;
  readonly y: number;
}

const FONT = '12px "JetBrains Mono", ui-monospace, Menlo, monospace';
const FONT_STRONG = '700 12px "JetBrains Mono", ui-monospace, Menlo, monospace';
/** How much of the way to its new place the drawing moves each frame. */
const EASE = 0.2;

function readInks(node: HTMLElement): Inks {
  const style = getComputedStyle(node);
  const ink = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    hair: ink("hair"), text: ink("muted-foreground"), strong: ink("foreground"), up: ink("gain"), down: ink("fall"),
    script: ink("brake"), mark: ink("title"), on: ink("background"),
  };
}

/** Draws candles. It only runs while something moves, and glides to each new price instead of jumping. */
export class ChartPainter {
  private readonly context: CanvasRenderingContext2D;
  private readonly inks: Inks;
  private data: ChartData = { candles: [], marks: [], entry: null };
  private view: View | null = null;
  private range: Range | null = null;
  private price: number | null = null;
  private pointer: Pointer | null = null;
  private size = { width: 0, height: 0 };
  private frame = 0;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d")!;
    this.inks = readInks(canvas);
  }

  resize(width: number, height: number): void {
    if (width === this.size.width && height === this.size.height) return;
    const ratio = devicePixelRatio || 1;
    this.size = { width, height };
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.view = null;
    this.range = null;
    this.now();
  }

  show(data: ChartData): void {
    const first = this.data.candles.length === 0;
    this.data = data;
    this.view = null;
    if (first) {
      this.range = null;
      this.price = null;
    }
    this.soon();
  }

  /** Returns the candle under the pointer, by its place among those in view. */
  point(pointer: Pointer | null): number | null {
    this.pointer = pointer;
    this.soon();
    if (!pointer || !this.view || this.view.candles.length === 0) return null;
    const { index } = scaleOf(this.view.range, this.view, this.size.width, this.size.height);
    return Math.min(this.view.candles.length - 1, Math.max(0, index(pointer.x)));
  }

  /** Where a candle is, for someone who moves along them with the keyboard. */
  placeOf(index: number): Pointer | null {
    if (!this.view || !this.range) return null;
    const { x, y } = scaleOf(this.range, this.view, this.size.width, this.size.height);
    const candle = this.view.candles[index];
    return candle ? { x: x(index), y: y(candle.close) } : null;
  }

  get candles(): View["candles"] {
    return this.view?.candles ?? [];
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** Paints in this frame, for a size that has just changed. */
  private now(): void {
    this.stop();
    if (this.paint()) this.soon();
  }

  private soon(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.paint()) this.soon();
    });
  }

  /** True while it still has some way to go. */
  private paint(): boolean {
    const { width, height } = this.size;
    if (width === 0 || height === 0) return false;
    this.view ??= viewOf(this.data, width);
    const { candles, range: target } = this.view;
    const latest = candles.at(-1)?.close ?? null;
    const near = (target.high - target.low) / 2_000;
    const ease = (from: number, to: number) => (this.calm.matches || Math.abs(to - from) < near ? to : from + (to - from) * EASE);
    this.range = this.range ? { low: ease(this.range.low, target.low), high: ease(this.range.high, target.high) } : target;
    this.price = latest === null ? null : this.price === null ? latest : ease(this.price, latest);
    this.draw(this.view, this.range, this.price);
    return this.range.low !== target.low || this.range.high !== target.high || this.price !== latest;
  }

  private draw(view: View, range: Range, price: number | null): void {
    const { context: pen, inks, size: { width, height } } = this;
    const { candles, spans, marks, entryIndex, times, step } = view;
    const { x, y, floor, right } = scaleOf(range, view, width, height);
    pen.clearRect(0, 0, width, height);
    pen.lineWidth = 1;
    pen.textBaseline = "middle";

    const line = (x1: number, y1: number, x2: number, y2: number, ink: string, dash: readonly number[] = []) => {
      pen.strokeStyle = ink;
      pen.setLineDash([...dash]);
      pen.beginPath();
      pen.moveTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5);
      pen.lineTo(Math.round(x2) + 0.5, Math.round(y2) + 0.5);
      pen.stroke();
      pen.setLineDash([]);
    };
    const words = (text: string, at: number, line_: number, ink: string, align: CanvasTextAlign = "left", font = FONT) => {
      pen.font = font;
      pen.fillStyle = ink;
      pen.textAlign = align;
      pen.fillText(text, at, line_);
    };

    if (candles.length === 0 || price === null) {
      for (const share of [0.2, 0.4, 0.6, 0.8]) line(0, floor * share, right, floor * share, inks.hair);
      return;
    }
    const tag = y(price);
    for (const level of pricesIn(range)) {
      const at = y(level);
      if (at < 10 || at > floor - 6) continue;
      line(0, at, right, at, inks.hair);
      if (Math.abs(at - tag) > 18) words(level.toFixed(5), right + 10, at, inks.text);
    }
    for (const { from, to } of spans) {
      const [left, end] = [x(from) - step / 2, to === candles.length - 1 ? right : x(to) + step / 2];
      pen.globalAlpha = 0.06;
      pen.fillStyle = inks.script;
      pen.fillRect(left, 0, end - left, floor);
      pen.globalAlpha = 1;
      if (from > 0) line(left, 0, left, floor, inks.script, [3, 4]);
    }

    const wide = Math.max(1.5, step * 0.62);
    candles.forEach((candle, index) => {
      const last = index === candles.length - 1;
      const close = last ? price : candle.close;
      const up = close >= candle.open;
      const ink = up ? inks.up : inks.down;
      const [top, bottom] = [y(Math.max(candle.open, close)), y(Math.min(candle.open, close))];
      line(x(index) - 0.5, y(Math.max(candle.high, close)), x(index) - 0.5, y(Math.min(candle.low, close)), ink);
      pen.fillStyle = ink;
      pen.fillRect(x(index) - wide / 2, top, wide, Math.max(1.5, bottom - top));
    });

    if (entryIndex !== null && this.data.entry) {
      const at = y(this.data.entry.price);
      line(x(entryIndex), at, right, at, inks.mark, [2, 3]);
    }
    for (const { side, index, label } of marks) {
      const candle = candles[index];
      if (!candle) continue;
      const buy = side === "buy";
      const tip = buy ? Math.min(floor - 30, y(candle.low) + 7) : Math.max(26, y(candle.high) - 7);
      const base = tip + (buy ? 10 : -10);
      pen.fillStyle = buy ? inks.mark : inks.strong;
      pen.beginPath();
      pen.moveTo(x(index), tip);
      pen.lineTo(x(index) - 6, base);
      pen.lineTo(x(index) + 6, base);
      pen.fill();
      if (label) words(label, Math.min(right - 28, Math.max(28, x(index))), base + (buy ? 11 : -10), inks.strong, "center");
    }

    for (const { index, at } of times) {
      const place = x(index);
      if (place > 24 && place < right - 10) words(clockTime(at), place, height - 12, inks.text, "center");
    }

    const rising = price >= (candles.at(-1)?.open ?? price);
    line(0, tag, right, tag, inks.text, [1, 4]);
    pen.fillStyle = rising ? inks.up : inks.down;
    pen.fillRect(right + 2, tag - 11, AXIS.right - 4, 22);
    words(price.toFixed(5), right + 10, tag + 0.5, inks.on, "left", FONT_STRONG);
    this.crosshair(view, range, line, words);
  }

  private crosshair(
    view: View,
    range: Range,
    line: (x1: number, y1: number, x2: number, y2: number, ink: string, dash?: readonly number[]) => void,
    words: (text: string, at: number, line: number, ink: string, align?: CanvasTextAlign, font?: string) => void,
  ): void {
    const { pointer, inks, context: pen, size: { width, height } } = this;
    if (!pointer) return;
    const { candles } = view;
    const { x, floor, right, price, index } = scaleOf(range, view, width, height);
    const at = Math.min(candles.length - 1, Math.max(0, index(pointer.x)));
    const candle = candles[at];
    if (!candle || pointer.y > floor) return;
    line(x(at), 0, x(at), floor, inks.text, [3, 3]);
    line(0, pointer.y, right, pointer.y, inks.text, [3, 3]);
    pen.fillStyle = inks.strong;
    pen.fillRect(right + 2, pointer.y - 11, AXIS.right - 4, 22);
    words(price(pointer.y).toFixed(5), right + 10, pointer.y + 0.5, inks.on, "left", FONT_STRONG);
    const place = Math.min(right - 24, Math.max(24, x(at)));
    pen.fillRect(place - 24, height - 23, 48, 21);
    words(clockTime(candle.at), place, height - 12, inks.on, "center", FONT_STRONG);
  }
}
