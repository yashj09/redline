import { useSyncExternalStore } from "react";
import { OnItsOwn } from "@/sections/on-its-own";
import { RealAndPractice } from "@/sections/real-and-practice";
import { SiteFooter } from "@/sections/site-footer";
import { SiteHeader } from "@/sections/site-header";
import { TestnetProof } from "@/sections/testnet-proof";
import { ThreeLines } from "@/sections/three-lines";
import { Stage } from "@/stage/stage";
import type { PracticeStore } from "./store";

export function PracticePage({ store }: { readonly store: PracticeStore }) {
  const view = useSyncExternalStore(store.subscribe, store.getView);
  return (
    <>
      <main id="top">
        <Stage store={store} view={view} header={<SiteHeader />} />
        <OnItsOwn history={view.history} />
        <ThreeLines />
        <RealAndPractice />
        <TestnetProof />
      </main>
      <SiteFooter />
    </>
  );
}
