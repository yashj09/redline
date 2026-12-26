import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { MoveVerticalIcon } from "lucide-react";
import { shortUsd, usd } from "@/stage/money";
import { measure, onPhone, useDrawing } from "../figures";
import { Frame } from "../frame";
import { AmountInput } from "../parts";
import { cents, HIGHEST_DRAWN_LIMIT, readAmount } from "../rules";
import { heightOf, limitAt, type LineBox } from "./line-scale";

const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10,
};
const HIGHEST_LIMIT = 1_000_000;
/** Room that stays above the line for the heading. */
const HEADROOM = { phone: 58, wide: 96 };
/** Below this height on a phone, the sentence under the heading fades instead of touching the line. */
const SENTENCE_ROOM = 116;
/** The input and its note need this much height beside the figure. */
const WORDS_ROOM = 205;

function limitProblem(amount: number | null): string | null {
  if (amount === null || amount < 1) return "Type an amount of $1 or more.";
  return amount > HIGHEST_LIMIT ? `The most is ${shortUsd(HIGHEST_LIMIT)}. Type that or less.` : null;
}

interface LineScreenProps {
  readonly title: string;
  readonly limit: number;
  readonly onLimit: (limit: number) => void;
  readonly inMarket?: number;
  readonly step?: ReactNode;
  readonly actions: (ready: boolean) => ReactNode;
  readonly extra?: ReactNode;
  readonly notice?: ReactNode;
}

/** The line itself is the control: drag it, use the arrow keys, or type. */
export function LineScreen({ title, limit, onLimit, inMarket = 0, step, actions, extra, notice }: LineScreenProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const [rest, setRest] = useState<{ box: LineBox; zone: number; phone: boolean } | null>(null);
  const probe = useRef<HTMLElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);
  const drag = useRef<{ readonly y: number; readonly height: number } | null>(null);

  useLayoutEffect(() => {
    const read = () => {
      const { offsetHeight: height, offsetWidth: zone } = probe.current!;
      const phone = onPhone();
      setRest({ box: { field: height, reach: zone - (phone ? HEADROOM.phone : HEADROOM.wide) }, zone, phone });
    };
    read();
    addEventListener("resize", read);
    return () => removeEventListener("resize", read);
  }, []);

  const height = rest ? heightOf(limit, rest.box) : null;
  const zone = rest && height !== null ? rest.zone + rest.box.field - height : null;

  useDrawing(({ draw }) => {
    const box = measure(field.current!);
    draw(figure.current, usd(limit), { x: box.left, y: box.height + 2, width: box.width, height: box.height - 14 });
  });

  const set = (next: number) => {
    setTyped(null);
    onLimit(Math.min(HIGHEST_LIMIT, Math.max(1, cents(next))));
  };
  const type = (text: string) => {
    const amount = readAmount(text);
    setTyped(text);
    if (limitProblem(amount) === null) onLimit(amount!);
  };
  const problem = typed === null ? null : limitProblem(readAmount(typed));

  const grab = {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || height === null) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { y: event.clientY, height };
    },
    onPointerMove: (event: PointerEvent) => {
      if (drag.current && rest) set(limitAt(drag.current.height + drag.current.y - event.clientY, rest.box));
    },
    onPointerUp: () => { drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
  };

  return (
    <Frame
      kind="draw"
      title={title}
      sub={
        <p style={{ opacity: rest?.phone && zone !== null ? Math.min(1, Math.max(0, (zone - SENTENCE_ROOM) / 12)) : 1 }}>
          The most your agent can have in the market. Past it, the contract says no.
        </p>
      }
      above={<i ref={probe} className="invisible absolute h-(--field-rest) w-(--zone-rest)" />}
      style={height === null || zone === null ? undefined : { "--height": `${height}px`, "--zone": `${zone}px` } as React.CSSProperties}
      band={
        <>
          <span className="left-gutter">Your limit</span>
          <span className="right-gutter gap-1.5">
            Drag <MoveVerticalIcon aria-hidden="true" className="size-4" strokeWidth={3} />
          </span>
        </>
      }
      bandProps={{
        ...grab,
        className: "frame-grab select-none",
        role: "slider",
        tabIndex: 0,
        "aria-label": "Your limit in dollars",
        "aria-orientation": "vertical",
        "aria-valuemin": 1,
        "aria-valuemax": Math.max(HIGHEST_DRAWN_LIMIT, limit),
        "aria-valuenow": limit,
        "aria-valuetext": usd(limit),
        onKeyDown: (event: KeyboardEvent) => {
          const step = KEY_STEPS[event.key];
          if (!step) return;
          event.preventDefault();
          set(limit + step);
        },
      }}
      fieldProps={{ ...grab, ref: field, className: "frame-grab" }}
      low={height !== null && height < WORDS_ROOM}
      field={<div ref={figure} aria-hidden="true" className="figure text-line" />}
      side={
        <>
          <AmountInput
            id="limit"
            label="Drag the line, or type it"
            value={typed ?? shortUsd(limit).slice(1)}
            error={problem}
            onChange={type}
            onBlur={() => { if (!problem) setTyped(null); }}
          />
          {!problem && (
            <p>
              {inMarket > limit
                ? `It already has ${usd(inMarket)} in the market. That trade stays open. It just can\u2019t add to it.`
                : `A ${usd(limit)} trade can pass. ${usd(limit + 0.01)} is refused.`}
            </p>
          )}
          {notice}
        </>
      }
      caption={step && <p className="text-note text-muted-foreground">{step}</p>}
      actions={
        <>
          {actions(problem === null)}
          {extra && <span className="max-md:hidden">{extra}</span>}
        </>
      }
      extra={extra && <span className="md:hidden">{extra}</span>}
    />
  );
}
