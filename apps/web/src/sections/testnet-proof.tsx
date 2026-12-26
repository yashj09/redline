import { PROOFS } from "@/lib/proof";
import { Section } from "./section";

export function TestnetProof() {
  return (
    <Section title="Testnet proof." id="proof">
      <ul className="mt-[clamp(2.5rem,5vw,4.75rem)] border-t-8 border-foreground">
        {PROOFS.map(({ hash, url, title, detail, failed }) => (
          <li key={hash} className="border-b">
            <a
              href={url}
              target="_blank"
              rel="noopener"
              className="group grid items-baseline gap-x-6 gap-y-1.5 py-5 md:grid-cols-[minmax(0,1fr)_auto]"
            >
              <span className="text-heading decoration-2 underline-offset-[0.14em] group-hover:underline">{title}</span>
              <span className="text-[0.9375rem] text-muted-foreground">
                {failed ? "Failed transaction" : "Transaction"} {hash.slice(0, 8)}
              </span>
              <span className="text-muted-foreground">{detail}</span>
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
