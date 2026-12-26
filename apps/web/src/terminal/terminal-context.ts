import { createContext, use } from "react";
import type { DrillAction } from "@/app/drills";
import type { Candle } from "@/market/candles";
import type { MarketView } from "@/market/market-store";

/** The windows that open over the terminal. */
export type WindowName = "withdraw" | "limit" | "add" | "stop" | "commands" | "keys";

export interface TerminalControls {
  readonly market: MarketView;
  /** Real trades from before the ones on the Dashboard. */
  readonly readEarlier: () => Promise<readonly Candle[]>;
  /** Real trades and then every price the agent has read. */
  readonly candles: readonly Candle[];
  readonly open: WindowName | null;
  readonly show: (window: WindowName | null) => void;
  readonly drill: (action: DrillAction) => void;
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
