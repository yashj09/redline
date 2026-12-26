import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clockTime } from "@/lib/time";
import { signedPercent } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Candle } from "./candles";
import type { ChartData } from "./chart-layout";
import { ChartPainter } from "./chart-painter";

interface ChartProps extends ChartData {
  /** Said to screen readers, which cannot see the drawing. */
  readonly label: string;
  readonly className?: string;
}

const STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };

/** One-minute candles with trades on them. Point at it, or use the arrow keys, to read a candle. */
export function Chart({ candles, marks, entry, whole, label, className }: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const painter = useRef<ChartPainter | null>(null);
  const picked = useRef<number | null>(null);
  const [read, setRead] = useState<Candle | null>(null);

  useLayoutEffect(() => {
    const drawing = new ChartPainter(canvas.current!);
    painter.current = drawing;
    const fit = () => drawing.resize(host.current!.clientWidth, host.current!.clientHeight);
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(host.current!);
    return () => {
      sizes.disconnect();
      drawing.stop();
    };
  }, []);

  useLayoutEffect(() => painter.current?.show({ candles, marks, entry, whole }), [candles, marks, entry, whole]);

  // The first paint may come before the font does.
  useEffect(() => {
    void document.fonts.ready.then(() => painter.current?.point(null));
  }, []);

  const point = (at: { x: number; y: number } | null) => {
    const index = painter.current?.point(at) ?? null;
    picked.current = index;
    setRead(index === null ? null : (painter.current?.candles[index] ?? null));
  };
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    point({ x: event.clientX - box.left, y: event.clientY - box.top });
  };
  const walk = (event: KeyboardEvent) => {
    const step = STEPS[event.key];
    const last = (painter.current?.candles.length ?? 0) - 1;
    if (step === undefined || last < 0) return;
    event.preventDefault();
    const next = Math.min(last, Math.max(0, (picked.current ?? last + 1) + step));
    point(painter.current?.placeOf(next) ?? null);
  };

  return (
    <div
      ref={host}
      role="img"
      aria-label={label}
      tabIndex={0}
      className={cn("relative min-h-0 min-w-0 flex-1 cursor-crosshair touch-pan-y overflow-hidden focus-visible:-outline-offset-2", className)}
      onPointerMove={follow}
      onPointerDown={follow}
      onPointerLeave={() => point(null)}
      onKeyDown={walk}
      onBlur={() => point(null)}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      {read && <Reading candle={read} />}
    </div>
  );
}

function Reading({ candle: { at, open, high, low, close, scripted } }: { readonly candle: Candle }) {
  const values = [["O", open], ["H", high], ["L", low], ["C", close]] as const;
  return (
    <p aria-live="polite" className="absolute top-2 left-2 flex flex-wrap gap-x-3 border bg-card px-2 py-1 text-xs">
      <span>{clockTime(at)}</span>
      {values.map(([name, value]) => (
        <span key={name}>
          <span className="text-muted-foreground">{name}</span> {value.toFixed(5)}
        </span>
      ))}
      <span className={close >= open ? "text-gain" : "text-muted-foreground"}>{signedPercent(close / open - 1)}</span>
      <span className={scripted ? "text-brake" : "text-muted-foreground"}>{scripted ? "scripted" : "real"}</span>
    </p>
  );
}
