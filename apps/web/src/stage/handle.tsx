import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import type { PracticeStore } from "@/practice/store";
import { askFromHeight } from "./geometry";
import type { NodeRef } from "./figures";
import { AUTO_ASK, LIMIT, MAX_ASK, MIN_ASK } from "./machine";
import { usd } from "./money";
import type { StagePainter } from "./painter";
import type { Scene } from "./scene";

const DRAG_STARTS_AFTER = 4;
const STEPS: Readonly<Record<string, number>> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
  PageUp: 10,
  PageDown: -10,
};

interface Drag {
  readonly pointer: number;
  readonly startY: number;
  readonly startHeight: number;
  moved: boolean;
}

interface HandleProps {
  readonly store: PracticeStore;
  readonly scene: Scene;
  readonly painter: RefObject<StagePainter | null>;
  readonly nodeRef: NodeRef;
  readonly onKeyboard: (focused: boolean) => void;
}

/** The part of the stage you can grab: the money itself. */
export function Handle({ store, scene, painter, nodeRef, onKeyboard }: HandleProps) {
  const drag = useRef<Drag | null>(null);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    const box = painter.current?.box;
    if (event.button !== 0 || !scene.grabbable || !box || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      startY: event.clientY,
      startHeight: (scene.money / LIMIT) * box.field,
      moved: false,
    };
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    const box = painter.current?.box;
    if (!active || !box || event.pointerId !== active.pointer) return;
    const rise = active.startY - event.clientY;
    if (!active.moved) {
      if (Math.abs(rise) < DRAG_STARTS_AFTER) return;
      active.moved = true;
      store.grab();
    }
    store.drag(askFromHeight(active.startHeight + rise, box));
  };

  const finish = (event: PointerEvent<HTMLDivElement>, done: () => void) => {
    if (drag.current?.pointer !== event.pointerId) return;
    if (drag.current.moved) done();
    drag.current = null;
  };

  const press = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!scene.grabbable) return;
    const step = STEPS[event.key];
    if (step) {
      event.preventDefault();
      if (!scene.live) store.grab();
      store.drag(scene.sliderValue + (event.shiftKey ? Math.sign(step) * 0.01 : step));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (scene.live) store.release();
      else store.try(AUTO_ASK);
    } else if (event.key === "Escape") {
      store.cancel();
    }
  };

  return (
    <div
      ref={nodeRef("handle")}
      className="stage-handle"
      role="slider"
      tabIndex={0}
      aria-label="Trade size to ask the contract for"
      aria-orientation="vertical"
      aria-valuemin={MIN_ASK}
      aria-valuemax={MAX_ASK}
      aria-valuenow={scene.sliderValue}
      aria-valuetext={usd(scene.sliderValue)}
      aria-disabled={!scene.grabbable}
      aria-describedby="stage-keys"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(event) => finish(event, store.release)}
      onPointerCancel={(event) => finish(event, store.cancel)}
      onKeyDown={press}
      onFocus={(event) => onKeyboard(event.currentTarget.matches(":focus-visible"))}
      onBlur={() => onKeyboard(false)}
    />
  );
}
