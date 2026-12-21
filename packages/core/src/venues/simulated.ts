import {
  MODES,
  canSetMode,
  parsePrice18,
  parseTokenAmount,
  parseUnixSeconds,
  type Address,
  type Intent,
  type Lifecycle,
  type Mandate,
  type Mode,
  type Outcome,
  type PositionView,
  type PriceTick,
  type Side,
  type TokenAmount,
  type Venue,
  type VenueAdapter,
} from "../domain.js";
import { ZENEX_DEFAULT_EXEC_FEE, ZENEX_DEFAULT_NOTIONAL_LOCK_SEC } from "./zenex.js";

export interface SimulatedVenueOptions {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  readonly initialBalance?: TokenAmount;
  readonly initialMode?: Mode;
  readonly initialLifecycle?: Lifecycle;
  readonly execFee?: TokenAmount;
  readonly notionalLockSeconds?: number;
}

export class SimulatedVenueAdapter implements VenueAdapter {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  private balance: bigint;
  private currentMode: Mode;
  private currentLifecycle: Lifecycle;
  private readonly execFee: bigint;
  private readonly notionalLockSeconds: number;
  private readonly openPositions = new Map<Side, PositionView>();

  constructor(options: SimulatedVenueOptions) {
    this.venue = options.venue;
    this.balance = options.initialBalance ?? parseTokenAmount(200_000_000n); // 20 USDC
    this.currentMode = options.initialMode ?? "Normal";
    this.currentLifecycle = options.initialLifecycle ?? "Active";
    this.execFee = options.execFee ?? ZENEX_DEFAULT_EXEC_FEE;
    this.notionalLockSeconds = options.notionalLockSeconds ?? ZENEX_DEFAULT_NOTIONAL_LOCK_SEC;
  }

  get idleBalance(): TokenAmount {
    return parseTokenAmount(this.balance);
  }

  get mode(): Mode {
    return this.currentMode;
  }

  get lifecycle(): Lifecycle {
    return this.currentLifecycle;
  }

  setOwnerMode(to: Mode): void {
    if (!canSetMode("owner", this.currentMode, to, this.currentLifecycle)) {
      throw new Error(`Owner cannot set mode ${this.currentMode} -> ${to} in lifecycle ${this.currentLifecycle}`);
    }
    this.currentMode = to;
  }

  deposit(amount: TokenAmount): void {
    if (this.currentLifecycle !== "Active") {
      throw new Error(`Simulated Mandate is ${this.currentLifecycle}, cannot deposit`);
    }
    if (amount <= 0n) {
      throw new Error("Deposit amount must be positive");
    }
    this.balance += amount;
  }

  withdraw(amount: TokenAmount): void {
    if (this.currentLifecycle === "Unwound") {
      throw new Error("Simulated Mandate is Unwound, cannot withdraw");
    }
    if (amount <= 0n || amount > this.balance) {
      throw new Error("Insufficient simulated Mandate idle balance for withdrawal");
    }
    this.balance -= amount;
  }

  kill(): void {
    if (this.currentLifecycle !== "Active") {
      throw new Error(`Simulated Mandate is ${this.currentLifecycle}, cannot kill`);
    }
    this.currentLifecycle = "Killed";
    this.currentMode = "Stopped";
  }

  unwind(tick: PriceTick, bounty: TokenAmount): { bountyPaid: TokenAmount; returnedToOwner: TokenAmount } {
    if (this.currentLifecycle === "Unwound") {
      throw new Error("Simulated Mandate already Unwound");
    }
    for (const [side, existing] of [...this.openPositions.entries()]) {
      const fillPrice = side === "long" ? tick.bid : tick.ask;
      const delta =
        side === "long" ? fillPrice - existing.entryPrice : existing.entryPrice - fillPrice;
      const realizedPnl = (existing.notional * delta) / existing.entryPrice;
      const returned = existing.margin + realizedPnl;
      if (this.balance >= this.execFee) {
        this.balance -= this.execFee;
      }
      if (returned > 0n) {
        this.balance += returned;
      }
      this.openPositions.delete(side);
    }
    const paidBounty = this.balance >= bounty ? bounty : this.balance;
    const toOwner = this.balance - paidBounty;
    this.balance = 0n;
    this.currentLifecycle = "Unwound";
    this.currentMode = "Stopped";
    return {
      bountyPaid: parseTokenAmount(paidBounty),
      returnedToOwner: parseTokenAmount(toOwner),
    };
  }

  async positions(_holder: Address): Promise<readonly PositionView[]> {
    const out: PositionView[] = [];
    const longPos = this.openPositions.get("long");
    const shortPos = this.openPositions.get("short");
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
      if (!canSetMode("agent", this.currentMode, intent.to, this.currentLifecycle)) {
        throw new Error(
          `Simulated Mandate rejected agent set_mode(${this.currentMode} -> ${intent.to})`,
        );
      }
      this.currentMode = intent.to;
      return { kind: "simulated", fillPrice: tick.price };
    }

    if (intent.kind === "open") {
      if (this.currentLifecycle !== "Active" || this.currentMode !== "Normal") {
        throw new Error(`Simulated Mandate forbids open in mode=${this.currentMode}`);
      }
      if (intent.market !== this.venue.market) {
        throw new Error(`Simulated Mandate: market ${intent.market} not allowed`);
      }
      const required = intent.margin + this.execFee;
      if (required > this.balance) {
        throw new Error(
          `Simulated Mandate insufficient balance: need ${required}, have ${this.balance}`,
        );
      }
      const fillPrice = intent.side === "long" ? tick.ask : tick.bid;
      this.balance -= required;

      const existing = this.openPositions.get(intent.side);
      const unlocksAt = parseUnixSeconds(tick.observedAt + this.notionalLockSeconds);
      if (existing) {
        const totalNotional = existing.notional + intent.notional;
        const totalMargin = existing.margin + intent.margin;
        const weightedEntry =
          (existing.notional * existing.entryPrice + intent.notional * fillPrice) / totalNotional;
        this.openPositions.set(intent.side, {
          venue: this.venue,
          side: intent.side,
          notional: parseTokenAmount(totalNotional),
          margin: parseTokenAmount(totalMargin),
          entryPrice: parsePrice18(weightedEntry > 0n ? weightedEntry : 1n),
          unlocksAt,
        });
      } else {
        this.openPositions.set(intent.side, {
          venue: this.venue,
          side: intent.side,
          notional: intent.notional,
          margin: intent.margin,
          entryPrice: fillPrice,
          unlocksAt,
        });
      }
      return { kind: "simulated", fillPrice };
    }

    if (
      this.currentLifecycle !== "Active" ||
      MODES.indexOf(this.currentMode) > MODES.indexOf("ReduceOnly")
    ) {
      throw new Error(`Simulated Mandate forbids reduce in mode=${this.currentMode}`);
    }
    const existing = this.openPositions.get(intent.side);
    if (!existing || existing.notional <= 0n) {
      throw new Error(`Simulated Zenex #720 PositionNotFound (${intent.side})`);
    }
    if (tick.observedAt <= existing.unlocksAt) {
      throw new Error(
        `Simulated Zenex #721 NotionalLocked until ${existing.unlocksAt} (now=${tick.observedAt})`,
      );
    }
    if (this.balance < this.execFee) {
      throw new Error(
        `Simulated Mandate insufficient idle balance for decrease exec_fee (${this.execFee})`,
      );
    }

    const fillPrice = intent.side === "long" ? tick.bid : tick.ask;
    const closeNotional =
      intent.notional === "all" || intent.notional >= existing.notional
        ? existing.notional
        : intent.notional;
    const isFullClose = closeNotional >= existing.notional;
    const releasedMargin = isFullClose
      ? existing.margin
      : (existing.margin * closeNotional) / existing.notional;
    const delta =
      intent.side === "long" ? fillPrice - existing.entryPrice : existing.entryPrice - fillPrice;
    const realizedPnl = (closeNotional * delta) / existing.entryPrice;
    const returned = releasedMargin + realizedPnl;

    this.balance -= this.execFee;
    if (returned > 0n) {
      this.balance += returned;
    }

    if (isFullClose) {
      this.openPositions.delete(intent.side);
    } else {
      this.openPositions.set(intent.side, {
        ...existing,
        notional: parseTokenAmount(existing.notional - closeNotional),
        margin: parseTokenAmount(existing.margin - releasedMargin),
      });
    }

    return { kind: "simulated", fillPrice };
  }
}

export class ShadowVenueAdapter implements VenueAdapter {
  readonly venue: Venue;

  constructor(venue: Venue) {
    this.venue = venue;
  }

  async positions(_holder: Address): Promise<readonly PositionView[]> {
    return [];
  }

  async execute(
    _mandate: Mandate,
    _intent: Exclude<Intent, { kind: "hold" }>,
    _tick: PriceTick,
  ): Promise<Outcome> {
    return { kind: "logged" };
  }
}
