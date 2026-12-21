import type { PriceSource, PriceSourceKind } from "../domain.js";
import { LivePriceSource, type LivePriceSourceOptions } from "./live.js";
import { ReplayPriceSource, type ReplayPriceSourceOptions } from "./replay.js";
import { ScenarioPriceSource, type ScenarioPriceSourceOptions } from "./scenario.js";

export * from "./decimal.js";
export * from "./live.js";
export * from "./scenario.js";
export * from "./switchable.js";
export * from "./replay.js";

export interface CreatePriceSourceOptions {
  readonly intervalMs?: number;
  readonly scenario?: string;
  readonly fixturePath?: string;
  readonly live?: LivePriceSourceOptions;
  readonly scenarioOpts?: Omit<ScenarioPriceSourceOptions, "scenario">;
  readonly replay?: ReplayPriceSourceOptions;
}

export type PriceSourceFactory = (options: CreatePriceSourceOptions) => PriceSource;

export const PRICE_SOURCE_REGISTRY: Readonly<Record<PriceSourceKind, PriceSourceFactory>> = {
  live: (opts) =>
    new LivePriceSource({
      intervalMs: opts.intervalMs,
      ...opts.live,
      kind: "live",
    }),
  mainnet: (opts) =>
    new LivePriceSource({
      intervalMs: opts.intervalMs,
      ...opts.live,
      kind: "mainnet",
    }),
  scenario: (opts) => {
    if (!opts.scenario) {
      throw new Error("Scenario price source requires a scenario name");
    }
    return new ScenarioPriceSource({
      scenario: opts.scenario,
      intervalMs: opts.intervalMs,
      ...opts.scenarioOpts,
    });
  },
  replay: (opts) =>
    new ReplayPriceSource({
      fixturePath: opts.fixturePath,
      ...opts.replay,
    }),
};

export function createPriceSource(
  kind: PriceSourceKind,
  options: CreatePriceSourceOptions = {},
): PriceSource {
  return PRICE_SOURCE_REGISTRY[kind](options);
}
