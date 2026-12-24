export interface FreshReader {
  readonly busy: boolean;
  refresh(): Promise<void>;
}

/**
 * Resolves only after a read that started at or after the call. A read already in flight may predate
 * the caller's transaction, so callers that arrive during it share one follow-up read.
 */
export function createFreshReader(read: () => Promise<void>): FreshReader {
  let inFlight: Promise<void> | null = null;
  let followUp: Promise<void> | null = null;

  const start = (): Promise<void> => {
    inFlight = read().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  return {
    get busy() {
      return inFlight !== null;
    },
    refresh() {
      if (!inFlight) return start();
      const next = () => {
        followUp = null;
        return start();
      };
      followUp ??= inFlight.then(next, next);
      return followUp;
    },
  };
}
