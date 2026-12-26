import { useLayoutEffect, useRef, type CSSProperties, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import { usd } from "@/stage/money";
import "./frame.css";

interface FrameProps {
  readonly kind?: "money" | "draw" | "list" | "promise" | "history" | "choices" | "page";
  readonly title: ReactNode;
  readonly sub?: ReactNode;
  /** What stands on the line, past the limit. */
  readonly above?: ReactNode;
  readonly aboveRef?: Ref<HTMLDivElement>;
  readonly band: ReactNode;
  readonly bandProps?: React.ComponentProps<"div">;
  readonly field?: ReactNode;
  readonly fieldProps?: React.ComponentProps<"div">;
  /** Money may use the whole row, not only the first column. */
  readonly wide?: boolean;
  readonly side?: ReactNode;
  /** The field is too low for the words beside it. */
  readonly low?: boolean;
  /** Money stands out of the line, so the words above it make room. */
  readonly over?: boolean;
  readonly floor?: ReactNode;
  readonly names?: ReactNode;
  readonly caption?: ReactNode;
  readonly actions?: ReactNode;
  readonly actionsWide?: boolean;
  readonly extra?: ReactNode;
  readonly below?: ReactNode;
  readonly style?: CSSProperties;
  readonly ref?: Ref<HTMLElement>;
}

/** Where the line was on the last screen, so that it travels only when the owner moved it. */
let lineWas: number | null = null;

function useLineTravel() {
  const band = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = band.current!;
    const from = lineWas === null ? 0 : lineWas - node.getBoundingClientRect().top;
    if (Math.abs(from) > 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], {
        duration: 320,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      });
    }
    return () => {
      lineWas = node.getBoundingClientRect().top;
    };
  }, []);
  return band;
}

export function Frame({
  kind = "money", title, sub, above, aboveRef, band, bandProps, field, fieldProps, wide = false, side, low = false, over = false, floor, names,
  caption, actions, actionsWide = false, extra, below, style, ref,
}: FrameProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const line = useLineTravel();

  useLayoutEffect(() => {
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  const words = <h1 ref={heading} tabIndex={-1} className="text-headline text-balance">{title}</h1>;
  return (
    <main ref={ref} className="frame" data-kind={kind} data-wide={wide} data-low={low} data-over={over} style={style}>
      <div className="frame-zone">
        {(above || aboveRef) && <div className="frame-above" ref={aboveRef} aria-hidden="true">{above}</div>}
        {words}
        {sub && <div className="text-pretty">{sub}</div>}
      </div>
      <div {...bandProps} ref={line} className={cn("frame-band", bandProps?.className)}>
        {band}
      </div>
      <div className="frame-stage">
        {field !== undefined && (
          <div {...fieldProps} className={cn("frame-field", fieldProps?.className)}>
            {field}
          </div>
        )}
        {kind !== "page" && (
          <div className="frame-floor" aria-hidden="true">
            {floor || <i className="inset-x-0" />}
          </div>
        )}
        {side && <div className="frame-side">{side}</div>}
        {names && <div className="frame-names">{names}</div>}
        {kind !== "page" && <div className="frame-caption">{caption}</div>}
        {actions && (
          <div className="frame-actions" data-wide={actionsWide}>
            {actions}
          </div>
        )}
        {extra && <div className="frame-extra">{extra}</div>}
        {below && <div className="frame-below">{below}</div>}
      </div>
    </main>
  );
}

/** The two ends of the red line on most screens. */
export function LineLabels({ limit, right }: { readonly limit: number; readonly right?: ReactNode }) {
  return (
    <>
      <span className="left-gutter">Your limit {usd(limit)}</span>
      {right && <span className="right-gutter">{right}</span>}
    </>
  );
}
