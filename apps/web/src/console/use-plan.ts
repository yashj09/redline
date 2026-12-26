import { useCallback, useEffect, useState } from "react";
import { errorText } from "./use-console";

/** Reads a plan from the Agent, again whenever `key` changes. A null key means there is nothing to read. */
export function usePlan<T>(key: string | null, read: () => Promise<T>) {
  const [plan, setPlan] = useState<T | null>(null);
  const [loading, setLoading] = useState(key !== null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPlan(await read());
    } catch (failure) {
      setPlan(null);
      setError(errorText(failure));
    } finally {
      setLoading(false);
    }
    // `read` closes over the same values that make up `key`.
  }, [key]);

  useEffect(() => {
    if (key !== null) void load();
    else setPlan(null);
  }, [key, load]);

  return { plan, loading, error, reload: () => void load() };
}
