import { parseTokenAmount, type TokenAmount } from "@redline/core";

export interface ParsedArgs {
  readonly command: string;
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const [rawCmd, ...rest] = argv;
  const command = rawCmd ?? "help";
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (!token.startsWith("--")) {
      if (token === "-h") {
        flags.help = true;
      } else {
        positionals.push(token);
      }
      continue;
    }

    const eq = token.indexOf("=");
    if (eq !== -1) {
      const key = token.slice(2, eq);
      const val = token.slice(eq + 1);
      flags[key] = val;
      continue;
    }

    const key = token.slice(2);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }

  return { command, positionals, flags };
}

export function getStringFlag(
  flags: Readonly<Record<string, string | boolean>>,
  name: string,
): string | undefined {
  const val = flags[name];
  if (typeof val === "string") return val;
  return undefined;
}

export function getBoolFlag(
  flags: Readonly<Record<string, string | boolean>>,
  name: string,
): boolean {
  const val = flags[name];
  if (typeof val === "boolean") return val;
  if (typeof val === "string") return val === "true" || val === "1";
  return false;
}

export function getNumberFlag(
  flags: Readonly<Record<string, string | boolean>>,
  name: string,
): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new TypeError(`--${name} must be a finite number, got "${raw}"`);
  }
  return parsed;
}

export function parseUsdcToStroops(raw: string): TokenAmount {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(trimmed)) {
    throw new TypeError(`Invalid USDC amount "${raw}" (expected positive decimal up to 7 decimals)`);
  }
  const [whole = "0", frac = ""] = trimmed.split(".");
  const stroops = BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
  if (stroops <= 0n) {
    throw new RangeError(`USDC amount must be positive, got "${raw}"`);
  }
  return parseTokenAmount(stroops);
}
