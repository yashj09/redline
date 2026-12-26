import { Button } from "@/components/ui/button";
import { usd } from "@/stage/money";
import { accountOf, MOST_ON_HOME } from "./account";
import { useOwner } from "./context";
import { RouteLink } from "./parts";
import { go } from "./route";
import { wordsFor } from "./strategy-words";

/** Closed agents, and any that do not fit on Home, stay within reach here. */
export function YourAgents({ onShow }: { readonly onShow: () => void }) {
  const { store, view } = useOwner();
  const { open, shown, current } = view.accounts;
  const all = (view.state?.strategies ?? []).map((row) => accountOf(row));
  const hidden = all.filter(({ id, status }) => (status === "closed" || open.length > MOST_ON_HOME) && id !== current?.id && !shown.some((account) => account.id === id));
  return (
    <section className="flex flex-col">
      {hidden.length > 0 && <h3 className="font-[680]">Your other agents</h3>}
      <ul className="text-note">
        {hidden.map(({ id, status, worth, row }) => {
          const { loan } = row.lending;
          return (
            <li key={id} className="flex items-baseline justify-between gap-4 border-b py-2.5">
              <span>
                {wordsFor(row.strategyKind, view.options).name}. {status !== "closed" ? usd(worth) : loan ? "Closed, with a loan still open." : "Closed."}
              </span>
              <Button
                variant="link"
                size="inline"
                onClick={() => {
                  store.choose(id);
                  onShow();
                  go(status !== "closed" ? "home" : loan ? "loan" : "history");
                }}
              >
                {status !== "closed" ? "Show it" : loan ? "See the loan" : "See what it did"}
              </Button>
            </li>
          );
        })}
      </ul>
      {open.length > 0 && open.length < MOST_ON_HOME && (
        <p className="md:hidden">
          <RouteLink to="setup" onClick={onShow}>Set up another agent</RouteLink>
        </p>
      )}
    </section>
  );
}
