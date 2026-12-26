import { StrKey, scValToNative, type xdr } from "@stellar/stellar-sdk";
import {
  parsePrice18,
  parseTokenAmount,
  parseUnixSeconds,
  type Address,
  type ContractId,
  type Intent,
  type Mandate,
  type Outcome,
  type PositionView,
  type Price18,
  type PriceTick,
  type Side,
  type Venue,
  type VenueAdapter,
} from "../domain.js";
import type { MandateClient } from "../mandate.js";
import { PRICE_SCALE } from "../prices/decimal.js";
import {
  SimulationError,
  scAddress,
  scBool,
  type Signer,
  type StellarClient,
  type TxSubmissionResult,
} from "../stellar.js";

export const ZENEX_POSITION_NOT_FOUND = 720;
export const ZENEX_DEFAULT_EXEC_FEE = parseTokenAmount(100_000n); // 0.01 USDC
export const ZENEX_DEFAULT_NOTIONAL_LOCK_SEC = 30;
const SLIPPAGE_BPS_NUM = 500n; // 5% price bound cushion for market fills
const BPS_DENOM = 10_000n;

export interface RawZenexPosition {
  readonly borrowing_idx: bigint;
  readonly decrease_orders: readonly number[];
  readonly funding_idx: bigint;
  readonly locked_notional: bigint;
  readonly margin: bigint;
  readonly notional: bigint;
  readonly priced_at: bigint;
  readonly tokens: bigint;
  readonly unlocks_at: bigint;
}

export function decodeZenexPosition(
  venue: Extract<Venue, { kind: "perp" }>,
  side: Side,
  raw: RawZenexPosition,
): PositionView | null {
  const notional = BigInt(raw.notional);
  if (notional <= 0n) return null;
  const margin = BigInt(raw.margin);
  const tokens = BigInt(raw.tokens);
  // Zenex stores notional and tokens at 7 decimals, prices at 18 decimals.
  const entryPriceRaw = tokens > 0n ? (notional * PRICE_SCALE) / tokens : 1n;
  return {
    venue,
    side,
    notional: parseTokenAmount(notional),
    margin: parseTokenAmount(margin),
    entryPrice: parsePrice18(entryPriceRaw > 0n ? entryPriceRaw : 1n),
    unlocksAt: parseUnixSeconds(Number(raw.unlocks_at)),
  };
}

export function computePriceBound(
  kind: "open" | "reduce",
  side: Side,
  tick: PriceTick,
  slippageBps: bigint = SLIPPAGE_BPS_NUM,
): Price18 {
  const isBuying = (kind === "open" && side === "long") || (kind === "reduce" && side === "short");
  if (isBuying) {
    return parsePrice18((tick.ask * (BPS_DENOM + slippageBps)) / BPS_DENOM);
  }
  const bound = (tick.bid * (BPS_DENOM - slippageBps)) / BPS_DENOM;
  return parsePrice18(bound > 0n ? bound : 1n);
}

export interface SignedReportRecord {
  readonly market: ContractId;
  readonly signedHex: string;
  readonly observedAt: number;
  readonly savedAt: number;
}

export interface ZenexAdapterOptions {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  readonly stellar: StellarClient;
  readonly mandateClient: MandateClient;
  readonly agentSigner: Signer;
  readonly reportSignerSeed: Uint8Array;
  readonly slippageBps?: bigint;
  readonly onSignedReport?: (record: SignedReportRecord) => void;
}

const FILL_EVENTS = new Set(["open_fill", "increase_fill", "decrease_fill", "close_fill"]);

/** The price and size the market reports for the order it filled. */
function readFill(
  market: ContractId,
  events: readonly xdr.ContractEvent[],
): Pick<Extract<Outcome, { kind: "submitted" }>, "fillPrice" | "fillNotional"> {
  for (const { contractId, body } of events) {
    const { topics, data } = body.value;
    if (!contractId || StrKey.encodeContract(contractId.value) !== market) continue;
    if (!topics[0] || !FILL_EVENTS.has(String(scValToNative(topics[0])))) continue;
    const fill = scValToNative(data) as { price: bigint; notional: bigint };
    return { fillPrice: parsePrice18(fill.price), fillNotional: parseTokenAmount(fill.notional) };
  }
  return {};
}

export function toSubmittedOutcome(market: ContractId, res: TxSubmissionResult): Outcome {
  return {
    kind: "submitted",
    txHash: res.txHash,
    status: res.status,
    ...(res.error ? { error: res.error } : {}),
    ...readFill(market, res.events ?? []),
  };
}

export class ZenexVenueAdapter implements VenueAdapter {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  private readonly stellar: StellarClient;
  private readonly mandateClient: MandateClient;
  private readonly agentSigner: Signer;
  private readonly reportSignerSeed: Uint8Array;
  private readonly slippageBps: bigint;
  private readonly onSignedReport?: (record: SignedReportRecord) => void;

  constructor(options: ZenexAdapterOptions) {
    this.venue = options.venue;
    this.stellar = options.stellar;
    this.mandateClient = options.mandateClient;
    this.agentSigner = options.agentSigner;
    this.reportSignerSeed = options.reportSignerSeed;
    this.slippageBps = options.slippageBps ?? SLIPPAGE_BPS_NUM;
    this.onSignedReport = options.onSignedReport;
  }

  private async readSide(holder: Address, side: Side): Promise<PositionView | null> {
    try {
      const raw = await this.stellar.readContract<RawZenexPosition>(
        this.venue.market,
        "get_position",
        scAddress(holder),
        scBool(side === "long"),
      );
      return decodeZenexPosition(this.venue, side, raw);
    } catch (err) {
      if (err instanceof SimulationError && err.contractErrorCode === ZENEX_POSITION_NOT_FOUND) {
        return null;
      }
      throw err;
    }
  }

  async positions(holder: Address): Promise<readonly PositionView[]> {
    const [longPos, shortPos] = await Promise.all([
      this.readSide(holder, "long"),
      this.readSide(holder, "short"),
    ]);
    const out: PositionView[] = [];
    if (longPos) out.push(longPos);
    if (shortPos) out.push(shortPos);
    return out;
  }

  async execute(
    _mandate: Mandate,
    intent: Exclude<Intent, { kind: "hold" }>,
    tick: PriceTick,
  ): Promise<Outcome> {
    if (intent.kind === "set-mode") {
      const res = await this.mandateClient.setMode(this.agentSigner, intent.to);
      return toSubmittedOutcome(this.venue.market, res);
    }

    if (intent.kind === "supply-idle") {
      const res = await this.mandateClient.supplyIdle(this.agentSigner, intent.pool, intent.amount);
      return toSubmittedOutcome(this.venue.market, res);
    }

    if (intent.kind === "recall-idle") {
      const res = await this.mandateClient.recallIdle(this.agentSigner, intent.pool, intent.amount);
      return toSubmittedOutcome(this.venue.market, res);
    }

    if (intent.kind === "refinance") {
      const res = await this.mandateClient.refinance(
        this.agentSigner,
        intent.toPool,
        intent.receiver,
      );
      return toSubmittedOutcome(this.venue.market, res);
    }

    const { signed, closeTime } = await this.stellar.buildSignedPriceReport(
      tick,
      this.reportSignerSeed,
    );
    this.onSignedReport?.({
      market: intent.market,
      signedHex: Buffer.from(signed).toString("hex"),
      observedAt: closeTime,
      savedAt: Math.floor(Date.now() / 1000),
    });

    if (intent.kind === "open") {
      const priceBound = computePriceBound("open", intent.side, tick, this.slippageBps);
      const orderArgs = {
        market: intent.market,
        side: intent.side,
        notional: intent.notional,
        margin: intent.margin,
        priceBound,
        signedPrice: signed,
      };
      const res = intent.fundFrom
        ? await this.mandateClient.openFunded(this.agentSigner, intent.fundFrom, orderArgs)
        : await this.mandateClient.open(this.agentSigner, orderArgs);
      return toSubmittedOutcome(this.venue.market, res);
    }

    const priceBound = computePriceBound("reduce", intent.side, tick, this.slippageBps);
    const res = await this.mandateClient.reduce(this.agentSigner, {
      market: intent.market,
      side: intent.side,
      notional: intent.notional,
      priceBound,
      signedPrice: signed,
    });
    return toSubmittedOutcome(this.venue.market, res);
  }
}

export async function readZenexPositions(
  stellar: StellarClient,
  venue: Extract<Venue, { kind: "perp" }>,
  holder: Address,
): Promise<readonly PositionView[]> {
  const readSide = async (side: Side): Promise<PositionView | null> => {
    try {
      const raw = await stellar.readContract<RawZenexPosition>(
        venue.market,
        "get_position",
        scAddress(holder),
        scBool(side === "long"),
      );
      return decodeZenexPosition(venue, side, raw);
    } catch (err) {
      if (err instanceof SimulationError && err.contractErrorCode === ZENEX_POSITION_NOT_FOUND) {
        return null;
      }
      throw err;
    }
  };
  const [longPos, shortPos] = await Promise.all([readSide("long"), readSide("short")]);
  const out: PositionView[] = [];
  if (longPos) out.push(longPos);
  if (shortPos) out.push(shortPos);
  return out;
}
