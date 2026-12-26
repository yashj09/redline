import { useCurrent, useOwner } from "../context";
import { Button } from "@/components/ui/button";
import { Failure, GoButton, RouteLink } from "../parts";
import { go, type Route } from "../route";
import { rulesOf, type Rules } from "../rules";
import { usd } from "@/stage/money";
import { HowScreen } from "./how-screen";
import { LineScreen } from "./line-screen";
import { ReviewScreen } from "./review-screen";

/** The same screens as setup, on an agent that already exists. */
export function Change({ route }: { readonly route: Route }) {
  const { store, view } = useOwner();
  const current = useCurrent();
  const { busy, edit } = view;
  const before = rulesOf(current);
  const rules = edit ?? before;
  const change = (next: Partial<Rules>) => store.setEdit({ ...rules, ...next });
  const restarts = current.needsYou || current.status === "stopped";
  const saving = busy === "save";
  const failure = <Failure view={view} tasks={["save"]} />;

  const save = async () => {
    if (await store.save(rules)) go("home");
  };
  const cancel = (
    <Button variant="link" size="inline" onClick={() => { store.setEdit(null); go("home"); }}>
      Cancel
    </Button>
  );

  switch (route) {
    case "change/how":
      return (
        <HowScreen
          key="how"
          limit={rules.limit}
          strategy={rules.strategy}
          onStrategy={(strategy) => change({ strategy })}
          locked={
            current.inMarket > 0
              ? `It has ${usd(current.inMarket)} in the market. You can change this once that is sold.`
              : null
          }
          step="2 of 2"
          actions={
            <>
              <GoButton onClick={() => go("change/review")}>Continue</GoButton>
              <RouteLink to="change">Back</RouteLink>
            </>
          }
        />
      );
    case "change/review":
      return (
        <ReviewScreen
          key="review"
          rules={rules}
          made
          onRules={change}
          notice={failure}
          actions={
            <>
              <GoButton disabled={busy !== null} running={saving} onClick={() => void save()}>
                {restarts ? "Save and start" : "Save"}
              </GoButton>
              <RouteLink to="change/how">Back</RouteLink>
            </>
          }
        />
      );
    default:
      return (
        <LineScreen
          key="line"
          title="Move your line."
          limit={rules.limit}
          onLimit={(limit) => change({ limit })}
          inMarket={current.inMarket}
          step={restarts ? "1 of 2" : `It is at ${usd(before.limit)} now.`}
          notice={failure}
          actions={
            restarts ? (
              <>
                <GoButton onClick={() => go("change/how")}>Continue</GoButton>
                {cancel}
              </>
            ) : (
              <>
                <GoButton
                  disabled={busy !== null || rules.limit === before.limit}
                  running={saving}
                  onClick={() => void save()}
                >
                  {rules.limit === before.limit ? "Move the line" : `Move it to ${usd(rules.limit)}`}
                </GoButton>
                {cancel}
              </>
            )
          }
          extra={!restarts && <RouteLink to="change/how">Change how it trades</RouteLink>}
        />
      );
  }
}
