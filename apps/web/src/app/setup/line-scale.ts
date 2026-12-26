import { HIGHEST_DRAWN_LIMIT } from "../rules";

/** Heights in pixels: the field under a $20 line, and how much further the line may climb. */
export interface LineBox {
  readonly field: number;
  readonly reach: number;
}

const FULL_FIELD = 20;
const CURVE = 1.5;

/** Up to $20 the scale is the one Home uses. Past it a pixel is worth more, so $100 still fits. */
export function heightOf(limit: number, { field, reach }: LineBox): number {
  if (limit <= FULL_FIELD) return (limit / FULL_FIELD) * field;
  const share = Math.min(1, (limit - FULL_FIELD) / (HIGHEST_DRAWN_LIMIT - FULL_FIELD));
  return field + reach * share ** (1 / CURVE);
}

/** Whole dollars, and steps of five once a pixel is worth more than one. */
export function limitAt(height: number, { field, reach }: LineBox): number {
  const share = Math.min(1, Math.max(0, (height - field) / reach));
  const limit =
    height <= field
      ? (height / field) * FULL_FIELD
      : FULL_FIELD + (HIGHEST_DRAWN_LIMIT - FULL_FIELD) * share ** CURVE;
  return Math.max(1, limit > 30 ? Math.round(limit / 5) * 5 : Math.round(limit));
}
