import { useEffect, useState } from "react";

const ROUTES = [
  "home",
  "setup",
  "setup/how",
  "setup/money",
  "setup/review",
  "setup/start",
  "change",
  "change/how",
  "change/review",
  "add",
  "history",
  "attention",
  "withdraw",
  "withdraw/done",
  "loan",
] as const;

export type Route = (typeof ROUTES)[number];

/** Null for the opening page, and for places on it like `#proof`. */
export function routeOf(hash: string): Route | null {
  return ROUTES.find((route) => hash === `#${route}`) ?? null;
}

export function go(route: Route, { replace = false } = {}): void {
  if (replace) location.replace(`#${route}`);
  else location.hash = route;
}

export function useRoute(): Route | null {
  const [route, setRoute] = useState(() => routeOf(location.hash));
  useEffect(() => {
    const follow = () => setRoute(routeOf(location.hash));
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, []);
  return route;
}
