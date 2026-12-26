/** Who enforces the line. The practice agent runs the contract's checks, but no contract. */
export const heldBy = (live: boolean): string =>
  live ? "Held by a Stellar contract" : "Practice contract";
