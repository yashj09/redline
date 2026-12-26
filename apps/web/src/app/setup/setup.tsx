import { useEffect } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useOwner } from "../context";
import { Failure, GoButton, RouteLink } from "../parts";
import { go, type Route } from "../route";
import { usd } from "@/stage/money";
import { feeProblem, NEW_DRAFT } from "../rules";
import { ConnectScreen } from "./connect-screen";
import { HowScreen } from "./how-screen";
import { LineScreen } from "./line-screen";
import { MoneyScreen } from "./money-screen";
import { ReviewScreen } from "./review-screen";
import { StartScreen } from "./start-screen";
import { WordsSheet } from "./words-sheet";

/** From nothing to a running agent. Nothing is sent until the last button. */
export function Setup({ route }: { readonly route: Route }) {
  const { store, view, live, wallet } = useOwner();
  const { draft, state, setup, busy, meta, accounts } = view;
  const owner = state?.owner;

  // Practice needs no key, so the page makes the owner itself.
  useEffect(() => {
    if (state && !live && !owner && !busy) void store.connectDemo();
  }, [state, live, owner, busy, store]);

  // The usual deposit, or what the wallet has when that is less.
  useEffect(() => {
    if (wallet !== null && wallet < NEW_DRAFT.deposit && draft.deposit === NEW_DRAFT.deposit && !busy) {
      store.setDraft({ deposit: wallet });
    }
  }, [wallet, draft.deposit, busy, store]);

  // A run that stopped halfway is finished before another one starts.
  useEffect(() => {
    if (setup?.failure && route !== "setup/start") go("setup/start", { replace: true });
    if (!setup && route === "setup/start") go("home", { replace: true });
  }, [setup, route]);

  if (live && !owner) return <ConnectScreen />;

  const tooDear = feeProblem(draft.fee, draft.deposit);
  const start = async () => {
    if (live) go("setup/start");
    const started = await store.startSetup();
    if (started) go("home", { replace: live });
    else if (!live) go("setup/start");
  };

  switch (route) {
    case "setup/how":
      return (
        <HowScreen
          key="how"
          limit={draft.limit}
          strategy={draft.strategy}
          onStrategy={(strategy) => store.setDraft({ strategy })}
          step="2 of 3"
          actions={
            <>
              <GoButton onClick={() => go("setup/money")}>Continue</GoButton>
              <RouteLink to="setup">Back</RouteLink>
            </>
          }
        />
      );
    case "setup/money":
      return (
        <MoneyScreen
          key="money"
          title="Put money in."
          limit={draft.limit}
          leverage={draft.leverage}
          amount={draft.deposit}
          onAmount={(deposit) => store.setDraft({ deposit })}
          step="3 of 3"
          actions={(ready) => (
            <>
              <GoButton disabled={!ready} onClick={() => go("setup/review")}>
                Continue
              </GoButton>
              <RouteLink to="setup/how">Back</RouteLink>
            </>
          )}
        />
      );
    case "setup/review":
      return (
        <ReviewScreen
          key="review"
          rules={draft}
          deposit={draft.deposit}
          made={false}
          onRules={store.setDraft}
          notice={
            <>
              {tooDear && (
                <Alert variant="destructive">
                  <AlertTitle>The thank-you fee is too large.</AlertTitle>
                  <AlertDescription>{tooDear}</AlertDescription>
                </Alert>
              )}
              <Failure view={view} tasks={["setup"]} />
            </>
          }
          actions={
            <>
              <GoButton disabled={busy !== null || tooDear !== null} running={busy === "setup"} onClick={() => void start()}>
                {draft.deposit > 0 ? `Start with ${usd(draft.deposit)}` : "Start it"}
              </GoButton>
              <RouteLink to="setup/money">Back</RouteLink>
            </>
          }
        />
      );
    case "setup/start":
      return setup && <StartScreen key="start" run={setup} />;
    default:
      return (
        <LineScreen
          key="line"
          title="Draw your line."
          limit={draft.limit}
          onLimit={(limit) => store.setDraft({ limit })}
          step="1 of 3"
          extra={meta?.ai.enabled && <WordsSheet />}
          actions={(ready) => (
            <>
              <GoButton disabled={!ready} onClick={() => go("setup/how")}>Continue</GoButton>
              {accounts.open.length > 0 && <RouteLink to="home">Cancel</RouteLink>}
            </>
          )}
        />
      );
  }
}
