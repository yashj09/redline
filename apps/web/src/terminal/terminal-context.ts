import { createContext, use } from "react";
import type { DrillAction } from "@/app/drills";
import type { Candle } from "@/market/candles";
import type { MarketStore, MarketView } from "@/market/market-store";

/** The windows that open over the terminal. */
export type WindowName = "withdraw" | "limit" | "add" | "stop" | "close" | "commands" | "keys";

export interface TerminalControls {
  readonly market: MarketView;
  /** The newest real trades, and as many hours before them as Horizon gives. */
  readonly readHours: MarketStore["readHours"];
  /** Real trades and then every price the agent has read. */
  readonly candles: readonly Candle[];
  readonly open: WindowName | null;
  /** Does nothing while the window that is open works on something. */
  readonly show: (window: WindowName | null) => void;
  /** Puts away this window and no other, for an action that has finished. */
  readonly close: (window: WindowName) => void;
  readonly drill: (action: DrillAction) => void;
  /** Starts the tour, on the Dashboard. */
  readonly tour: () => void;
  readonly touring: boolean;
  readonly endTour: () => void;
  /** What stands in the prompt, and the ways to change and send it. */
  readonly typed: string;
  readonly type: (text: string) => void;
  readonly send: (text?: string) => void;
}

export const TerminalContext = createContext<TerminalControls | null>(null);

export function useTerminal(): TerminalControls {
  const controls = use(TerminalContext);
  if (!controls) throw new Error("This belongs inside the terminal");
  return controls;
}
