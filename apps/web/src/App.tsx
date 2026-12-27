import { useEffect, useState } from "react";
import { newView } from "@/app/owner-view";
import type { OwnerStore } from "@/app/owner-store";
import { STARTING, type StatusReader } from "@/app/status";
import { MarketStore } from "@/market/market-store";
import { Terminal } from "@/terminal/terminal";

const market = new MarketStore();
market.start();

const loading = import("@/app/owner-store").then(({ OwnerStore }) => new OwnerStore());
const words = import("@/app/status-words").then(({ statusFor }) => statusFor);

const EMPTY = newView();
/** Stands in while the store's code loads. It shows an empty terminal, and passes on whatever is asked of it meanwhile. */
const early = new Proxy({} as OwnerStore, {
  get(_, name: keyof OwnerStore) {
    if (name === "getView") return () => EMPTY;
    if (name === "subscribe") return () => () => undefined;
    return async (...given: readonly unknown[]) => {
      const store = await loading;
      return (store[name] as (...args: readonly unknown[]) => unknown)(...given);
    };
  },
});

export function App() {
  const [store, setStore] = useState(early);
  const [read, setRead] = useState<StatusReader>(() => () => STARTING);
  useEffect(() => {
    void Promise.all([loading, words]).then(([loaded, statusFor]) => {
      setRead(() => statusFor);
      setStore(loaded);
      void loaded.begin();
    });
  }, []);
  return <Terminal store={store} read={read} market={market} />;
}
