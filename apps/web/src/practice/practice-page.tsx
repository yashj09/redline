import { useEffect, useSyncExternalStore } from "react";
import { OnItsOwn } from "@/sections/on-its-own";
import { RealAndPractice } from "@/sections/real-and-practice";
import { SiteFooter } from "@/sections/site-footer";
import { SiteHeader } from "@/sections/site-header";
import { TestnetProof } from "@/sections/testnet-proof";
import { ThreeLines } from "@/sections/three-lines";
import { Stage } from "@/stage/stage";
import type { PracticeStore } from "./store";

interface PracticePageProps {
  readonly store: PracticeStore;
  /** The visitor is about to open the app, so its code can start loading. */
  readonly onNearApp: () => void;
}

export function PracticePage({ store, onNearApp }: PracticePageProps) {
  const view = useSyncExternalStore(store.subscribe, store.getView);
  useEffect(() => store.resume(), [store]);
  return (
    <>
      <main id="top">
        <Stage store={store} view={view} header={<SiteHeader onNearApp={onNearApp} />} />
        <OnItsOwn history={view.history} onNearApp={onNearApp} />
        <ThreeLines />
        <RealAndPractice />
        <TestnetProof />
      </main>
      <SiteFooter />
    </>
  );
}
