import { cn } from "@/lib/utils";
import { Section } from "./section";

const SIDES = [
  {
    title: "Real",
    rule: "border-foreground",
    facts: [
      ["The refusal.", "Your browser asks the deployed contract on Stellar testnet. It answers without anything being submitted."],
      ["The limit.", "$20.00, stored in that contract. This page can\u2019t change it."],
      ["The agent.", "The same strategy and risk code that trades on testnet, making its own decisions."],
      ["The transactions below.", "Submitted to testnet, on the public ledger."],
    ],
  },
  {
    title: "Practice",
    rule: "border-border",
    facts: [
      ["The money.", "The agent\u2019s trades here are simulated. Nobody gains or loses anything."],
      ["The price.", "It starts from the live XLM price, then follows a script, so the crash happens when you press the button."],
      ["The clock.", "It runs at 10x, so a minute of missed check-ins takes about six seconds."],
      ["The check-ins.", "Simulated too. Nothing is sent to Stellar to keep this account open."],
    ],
  },
] as const;

export function RealAndPractice() {
  return (
    <Section title="What’s real, and what’s practice.">
      <div className="mt-[clamp(2.5rem,5vw,4.75rem)] grid gap-13 md:grid-cols-2 md:gap-12">
        {SIDES.map(({ title, rule, facts }) => (
          <div key={title}>
            <h3 className={cn("border-b-8 pb-4 text-title", rule)}>{title}</h3>
            <ul>
              {facts.map(([what, text]) => (
                <li key={what} className="border-b py-4 text-pretty">
                  <b className="font-bold">{what}</b> {text}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
