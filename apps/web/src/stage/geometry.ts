import { AUTO_ASK, LIMIT } from "./machine";

/** The stage in pixels. The field runs from the floor up to the line, the zone from the line up to the header. */
export interface Box {
  readonly gutter: number;
  readonly width: number;
  readonly field: number;
  readonly zone: number;
  /** Too narrow for a figure to fill the field without being crushed, so it sits on a solid block instead. */
  readonly slab: boolean;
}

const SLAB_BELOW = 2.2;
const LOSS_ROOM = 0.92;
const BRAKE_DEPTH = 0.46;

export const isSlab = (width: number, field: number): boolean => width / field < SLAB_BELOW;

/** Under the line, height is dollars. Over it a pixel is worth more, so $50 still fits on screen. */
export function askFromHeight(height: number, { field, zone }: Box): number {
  if (height <= field) return (Math.max(0, height) / field) * LIMIT;
  return LIMIT + (AUTO_ASK - LIMIT) * ((height - field) / zone) ** 1.35;
}

export function heightOverLine(ask: number, { zone }: Box): number {
  if (ask <= LIMIT) return 0;
  return Math.min(zone - 14, zone * ((ask - LIMIT) / (AUTO_ASK - LIMIT)) ** (1 / 1.35));
}

/** Pixels per dollar of loss. The brake stays at the same depth unless the loss would run off the floor. */
export function lossScale(brake: number, loss: number, { field }: Box): number {
  const scale = (field * BRAKE_DEPTH) / Math.max(brake, 0.01);
  return loss * scale > field * LOSS_ROOM ? (field * LOSS_ROOM) / loss : scale;
}
