import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

interface Store<T> {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getView: () => T;
}

/** Follows a store, and draws at most once a frame however often it changes. */
export function useStore<T>(store: Store<T>): T {
  const subscribe = useCallback((listener: () => void) => {
    let waiting = 0;
    const stop = store.subscribe(() => {
      waiting ||= requestAnimationFrame(() => {
        waiting = 0;
        listener();
      });
    });
    return () => {
      cancelAnimationFrame(waiting);
      stop();
    };
  }, [store]);
  return useSyncExternalStore(subscribe, store.getView);
}

/** The page's own clock, for something that counts down between two readings. */
export function useNow(everyMs: number, running = true): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(performance.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs, running]);
  return now;
}
