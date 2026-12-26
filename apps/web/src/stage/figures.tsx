import { useEffect, useRef, type RefObject } from "react";
import type { PracticeStore } from "@/practice/store";
import { FittedType, loadFigureFont } from "./fitted-type";
import { fuseLeft } from "./check-in";
import { StagePainter, type StageNodes } from "./painter";

type NodeName = keyof StageNodes;

export type NodeRef = <T extends HTMLElement>(name: NodeName) => (node: T | null) => void;

/** Collects the elements the painter moves, then draws them every frame. */
export function usePainter(store: PracticeStore): {
  readonly nodeRef: NodeRef;
  readonly painter: RefObject<StagePainter | null>;
} {
  const nodes = useRef<Partial<Record<NodeName, HTMLElement>>>({});
  const painter = useRef<StagePainter | null>(null);

  useEffect(() => {
    let frame = 0;
    let stopped = false;
    let resizing: ResizeObserver | null = null;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");

    void loadFigureFont().then(() => {
      if (stopped) return;
      const stage = new StagePainter(nodes.current as StageNodes, new FittedType());
      painter.current = stage;
      stage.measure();
      resizing = new ResizeObserver(() => stage.measure());
      resizing.observe(nodes.current.stage!);

      const draw = () => {
        store.tick();
        const now = performance.now();
        stage.tweens.calm = calm.matches;
        stage.draw(store.getView().scene, fuseLeft(store.getStage(), now), now);
        frame = requestAnimationFrame(draw);
      };
      draw();
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      resizing?.disconnect();
      painter.current = null;
    };
  }, [store]);

  const nodeRef: NodeRef = (name) => (node) => {
    if (node) nodes.current[name] = node;
  };
  return { nodeRef, painter };
}

/** The giant numbers. They are pictures of the scene, so screen readers get the words around them instead. */
export function Figures({ nodeRef }: { readonly nodeRef: NodeRef }) {
  return (
    <div aria-hidden="true">
      <div className="stage-above" ref={nodeRef("above")}>
        <div className="figure figure-ask" ref={nodeRef("ghost")} />
        <div className="figure figure-refused" ref={nodeRef("word")} />
      </div>
      <div className="stage-layer">
        <div className="slab" ref={nodeRef("moneySlab")} />
        <div className="figure" ref={nodeRef("money")} />
      </div>
      <div className="stage-layer stage-yours" ref={nodeRef("yours")}>
        <div className="figure" ref={nodeRef("moneyYours")} />
      </div>
      <div className="stage-layer" ref={nodeRef("lossUnder")}>
        <div className="slab" ref={nodeRef("lossUnderSlab")} />
        <div className="figure" ref={nodeRef("lossUnderFigure")} />
      </div>
      <div className="stage-layer text-brake" ref={nodeRef("lossOver")}>
        <div className="slab" ref={nodeRef("lossOverSlab")} />
        <div className="figure" ref={nodeRef("lossOverFigure")} />
      </div>
    </div>
  );
}
