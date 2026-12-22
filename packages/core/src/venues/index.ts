import type { RunModeSpec, Venue, VenueAdapter } from "../domain.js";
import {
  ShadowVenueAdapter,
  SimulatedVenueAdapter,
  type SimulatedVenueOptions,
} from "./simulated.js";
import { ZenexVenueAdapter, type ZenexAdapterOptions } from "./zenex.js";

export * from "./pnl.js";
export * from "./zenex.js";
export * from "./simulated.js";

export type ExecutionStyle = RunModeSpec["execution"];

export interface CreateVenueAdapterOptions {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  readonly simulated?: Omit<SimulatedVenueOptions, "venue">;
  readonly testnet?: Omit<ZenexAdapterOptions, "venue">;
}

export type VenueAdapterFactory = (options: CreateVenueAdapterOptions) => VenueAdapter;

export const VENUE_ADAPTER_REGISTRY: Readonly<Record<ExecutionStyle, VenueAdapterFactory>> = {
  simulated: (opts) =>
    new SimulatedVenueAdapter({
      venue: opts.venue,
      ...opts.simulated,
    }),
  testnet: (opts) => {
    if (!opts.testnet) {
      throw new Error("Testnet venue adapter requires stellar, mandateClient, agentSigner, and reportSignerSeed");
    }
    return new ZenexVenueAdapter({
      venue: opts.venue,
      ...opts.testnet,
    });
  },
  none: (opts) => new ShadowVenueAdapter({ venue: opts.venue, ...opts.simulated }),
};

export function createVenueAdapter(
  execution: ExecutionStyle,
  options: CreateVenueAdapterOptions,
): VenueAdapter {
  return VENUE_ADAPTER_REGISTRY[execution](options);
}
