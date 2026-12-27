import { useEffect, useRef } from "react";
import { driver, type Driver } from "driver.js";
import { useOwner } from "@/app/context";
import { useTab } from "@/app/route";
import { buttonVariants } from "@/components/ui/button";
import { useTerminal } from "@/terminal/terminal-context";
import { ASK_STEP, tourSteps, withAnswer } from "./steps";
import "./tour.css";

const ASKING = { nextBtnText: "Asking", disableButtons: ["next" as const] };

/** Shows a newcomer around, and ends on any way out: Done, the cross, Escape or a click beside it. */
export default function Tour({ onEnd }: { readonly onEnd: () => void }) {
  const { act } = useTerminal();
  const { ask } = useOwner().view;
  const tab = useTab();
  const guide = useRef<Driver | null>(null);
  const waiting = useRef(false);
  const latest = useRef({ act, onEnd });
  latest.current = { act, onEnd };

  useEffect(() => {
    const askIt = () => {
      if (waiting.current) return;
      waiting.current = true;
      guide.current?.updatePopover(ASKING);
      latest.current.act("break");
    };
    const next = () => (guide.current?.getActiveIndex() === ASK_STEP ? askIt() : guide.current?.moveNext());
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "b" && !event.metaKey && !event.ctrlKey && !event.altKey && guide.current?.getActiveIndex() === ASK_STEP) askIt();
    };
    const tour = driver({
      steps: tourSteps(),
      animate: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      duration: 250,
      overlayColor: "#000",
      overlayOpacity: 0.55,
      stagePadding: 4,
      stageRadius: 3,
      popoverOffset: 12,
      disableActiveInteraction: true,
      skipMissingElement: true,
      showButtons: ["next", "close"],
      showProgress: true,
      progressText: "{{current}} of {{total}}",
      nextBtnText: "Next",
      doneBtnText: "Got it",
      closeBtnLabel: "Skip the tour",
      onNextClick: next,
      onPopoverRender: ({ nextButton, closeButton }) => {
        nextButton.className += ` ${buttonVariants({ size: "sm" })}`;
        closeButton.className += ` ${buttonVariants({ variant: "ghost", size: "icon-sm", className: "text-xl" })}`;
      },
      onDestroyed: (_element, _step, { reason }) => {
        if (reason !== "api") latest.current.onEnd();
      },
    });
    guide.current = tour;
    tour.drive();
    addEventListener("keydown", press);
    return () => {
      removeEventListener("keydown", press);
      waiting.current = false;
      guide.current = null;
      tour.destroy();
    };
  }, []);

  useEffect(() => {
    if (!waiting.current || ask.kind !== "answered" || !guide.current) return;
    waiting.current = false;
    withAnswer(guide.current.getConfig().steps, ask);
    guide.current.moveNext();
  }, [ask]);

  useEffect(() => {
    if (tab !== "dashboard") latest.current.onEnd();
  }, [tab]);
  return null;
}
