import { useEffect, useState } from "react";

export const TABS = ["dashboard", "strategy", "journal", "contract"] as const;
export type Tab = (typeof TABS)[number];

/** Links from before the site had tabs. */
const OLD: Readonly<Record<string, Tab>> = { setup: "strategy", change: "strategy", history: "journal", proof: "contract", loan: "contract" };

export function tabOf(hash: string): Tab {
  const name = hash.replace(/^#/, "").split("/")[0] ?? "";
  return TABS.find((tab) => tab === name) ?? OLD[name] ?? "dashboard";
}

export function go(tab: Tab): void {
  if (tabOf(location.hash) !== tab) location.hash = tab;
}

export function useTab(): Tab {
  const [tab, setTab] = useState(() => tabOf(location.hash));
  useEffect(() => {
    const follow = () => setTab(tabOf(location.hash));
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, []);
  return tab;
}
