import { Section } from "./section";

const LINES = [
  {
    rule: "h-8 bg-line",
    title: "The limit is yours.",
    text: "A Stellar contract checks the size of every trade before it happens. With a $20 limit, $20.00 passes the size check and $20.01 does not.",
  },
  {
    rule: "h-1.5 rule-brake",
    title: "The agent brakes itself.",
    text: "At a $0.50 loss it stops opening trades and closes what it holds. Fast markets can overshoot, so this is a brake and not a wall.",
  },
  {
    rule: "h-2 bg-linear-to-r from-foreground from-62% to-border to-62%",
    title: "Anyone can end it.",
    text: "The agent has to keep checking in. If it goes quiet for about a minute, any passer-by can close the account for a small thank-you fee. The rest goes back to you. An open trade also needs a fresh price signed by our price signer. If that is offline, closing has to wait.",
  },
] as const;

export function ThreeLines() {
  return (
    <Section title="Three lines hold the agent.">
      <div className="mt-[clamp(2.5rem,5vw,4.75rem)]">
        {LINES.map(({ rule, title, text }) => (
          <div key={title}>
            <div className={`-mx-gutter ${rule}`} />
            <div className="grid gap-x-12 gap-y-3 pt-5 pb-[clamp(2.75rem,5.4vw,5.25rem)] md:grid-cols-[minmax(0,1fr)_minmax(0,31rem)]">
              <h3 className="text-title">{title}</h3>
              <p className="text-lede text-pretty">{text}</p>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}
