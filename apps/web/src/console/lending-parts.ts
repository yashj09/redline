import type { LendingView, StrategyRow } from "@/lib/wire";
import type { ConsoleActions } from "./use-actions";

/** What every lending task needs to know. */
export interface LendingPartProps {
  readonly actions: ConsoleActions;
  readonly account: StrategyRow;
  readonly owner: string | null;
  readonly lending: LendingView;
  readonly busy: boolean;
}

export const percent = (value: number | null): string => (value === null ? "n/a" : `${value.toFixed(2)}%`);
export const ratio = (value: number | null): string => value?.toFixed(3) ?? "n/a";
