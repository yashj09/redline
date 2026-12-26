import { useEffect, useRef, useState, type PointerEvent } from "react";
import { clockTime } from "@/lib/time";
import type { Sample } from "@/app/owner-view";
import { signedUsd } from "@/lib/money";

interface ResultCurveProps {
  readonly samples: readonly Sample[];
  /** The result at which the agent brakes. */
  readonly brakeAt: number;
}

const PAD = { top: 16, right: 62, bottom: 24, left: 10 };
/** The brake is drawn while it is this near. Further off it would flatten the curve. */
const NEAR = 4;

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = ref.current!;
    const sizes = new ResizeObserver(() => setSize({ width: node.clientWidth, height: node.clientHeight }));
    sizes.observe(node);
    return () => sizes.disconnect();
  }, []);
  return { ref, ...size };
}

/** The agent's own result since the page opened, with its loss brake once that is near. */
export function ResultCurve({ samples, brakeAt }: ResultCurveProps) {
  const { ref, width, height } = useSize();
  const [picked, setPicked] = useState<number | null>(null);
  const [first, last] = [samples[0], samples.at(-1)];
  const results = samples.map(({ result }) => result);
  const [least, most] = [Math.min(0, ...results), Math.max(0, ...results)];
  const spread = Math.max(0.04, most - least);
  const braking = brakeAt > least - spread * NEAR;
  const low = Math.min(least, braking ? brakeAt : 0) - spread * 0.12;
  const high = most + spread * 0.12;
  const [right, floor] = [width - PAD.right, height - PAD.bottom];
  const long = Math.max(60, (last?.at ?? 0) - (first?.at ?? 0));
  const x = (at: number) => PAD.left + ((at - (first?.at ?? 0)) / long) * (right - PAD.left);
  const y = (result: number) => PAD.top + ((high - result) / (high - low)) * (floor - PAD.top);

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const index = samples.findIndex((sample) => x(sample.at) >= at);
    setPicked(samples.length === 0 ? null : index < 0 ? samples.length - 1 : index);
  };
  const read = picked === null ? null : (samples[picked] ?? null);
  const label = last ? `Result ${signedUsd(last.result)}, between ${signedUsd(least)} and ${signedUsd(most)} since the page opened.` : "No result yet.";

  return (
    <div ref={ref} role="img" aria-label={label} className="relative min-h-0 flex-1 cursor-crosshair touch-pan-y" onPointerMove={point} onPointerDown={point} onPointerLeave={() => setPicked(null)}>
      {width > 0 && first && last && (
        <svg width={width} height={height} className="absolute inset-0 text-xs">
          <line x1={0} x2={right} y1={y(0)} y2={y(0)} className="stroke-border" />
          <text x={right + 8} y={y(0)} dominantBaseline="middle" className="fill-muted-foreground">$0.00</text>
          {braking && (
            <>
              <line x1={0} x2={right} y1={y(brakeAt)} y2={y(brakeAt)} strokeDasharray="8 5" className="stroke-brake" />
              <text x={PAD.left} y={y(brakeAt) - 7} className="fill-brake">loss brake, can overshoot</text>
              <text x={right + 8} y={y(brakeAt)} dominantBaseline="middle" className="fill-brake">{signedUsd(brakeAt)}</text>
            </>
          )}
          <polyline
            points={samples.map(({ at, result }) => `${x(at).toFixed(1)},${y(result).toFixed(1)}`).join(" ")}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            className="stroke-title"
          />
          <circle cx={x(last.at)} cy={y(last.result)} r={4} strokeWidth={2} className="fill-title stroke-card" />
          {Math.abs(y(last.result) - y(0)) > 14 && Math.abs(last.result) >= 0.005 && (
            <text x={right + 8} y={y(last.result)} dominantBaseline="middle" className="fill-foreground font-bold">{signedUsd(last.result)}</text>
          )}
          <text x={PAD.left} y={height - 7} className="fill-muted-foreground">{clockTime(first.at)}</text>
          <text x={right} y={height - 7} textAnchor="end" className="fill-muted-foreground">{clockTime(last.at)}</text>
          {read && (
            <>
              <line x1={x(read.at)} x2={x(read.at)} y1={0} y2={floor} strokeDasharray="3 3" className="stroke-muted-foreground" />
              <circle cx={x(read.at)} cy={y(read.result)} r={4} strokeWidth={2} className="fill-foreground stroke-card" />
            </>
          )}
        </svg>
      )}
      {read && (
        <p className="absolute top-2 left-2 flex gap-3 border bg-card px-2 py-1 text-xs">
          <span>{clockTime(read.at, true)}</span>
          <b className="font-bold">{signedUsd(read.result)}</b>
        </p>
      )}
    </div>
  );
}
