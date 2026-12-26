import {
  MODES,
  canSetMode,
  parsePrice18,
  parseTokenAmount,
  parseUnixSeconds,
  type Address,
  type ContractId,
  type IdleSupply,
  type Intent,
  type Lifecycle,
  type Limits,
  type LoanSnapshot,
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
import { SimulationError, formatContractError } from "../stellar.js";
import { ZENEX_DEFAULT_EXEC_FEE, ZENEX_DEFAULT_NOTIONAL_LOCK_SEC } from "./zenex.js";

export interface SimulatedVenueOptions {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  readonly initialBalance?: TokenAmount;
  readonly initialMode?: Mode;
  readonly initialLifecycle?: Lifecycle;
  readonly initialLoan?: LoanSnapshot | null;
  readonly execFee?: TokenAmount;
  readonly notionalLockSeconds?: number;
  /** Enforces Mandate expiry. A replay has no ledgers and leaves it out. */
  readonly currentLedger?: () => number;
}

const LEVERAGE_BPS_DENOM = 10_000n;

/** The error the deployed Mandate would fail simulation with. Codes are `MandateError` in the contract. */
function mandateError(code: number): SimulationError {
  return new SimulationError(`Contract error ${formatContractError(code)}`, `Error(Contract, #${code})`);
}

export class SimulatedVenueAdapter implements VenueAdapter {
  readonly venue: Extract<Venue, { kind: "perp" }>;
  private balance: bigint;
  private currentMode: Mode;
  private currentLifecycle: Lifecycle;
  private readonly execFee: bigint;
  private readonly notionalLockSeconds: number;
  private readonly currentLedger?: () => number;
  private readonly openPositions = new Map<Side, PositionView>();
  private readonly idleSupplyMap = new Map<ContractId, bigint>();
  private activeLoan: LoanSnapshot | null;

  constructor(options: SimulatedVenueOptions) {
    this.venue = options.venue;
    this.balance = options.initialBalance ?? parseTokenAmount(200_000_000n); // 20 USDC
    this.currentMode = options.initialMode ?? "Normal";
    this.currentLifecycle = options.initialLifecycle ?? "Active";
    this.activeLoan = options.initialLoan ?? null;
    this.execFee = options.execFee ?? ZENEX_DEFAULT_EXEC_FEE;
    this.notionalLockSeconds = options.notionalLockSeconds ?? ZENEX_DEFAULT_NOTIONAL_LOCK_SEC;
    this.currentLedger = options.currentLedger;
  }

  get idleBalance(): TokenAmount {
    return parseTokenAmount(this.balance);
  }

  get idleSupplies(): readonly IdleSupply[] {
    const out: IdleSupply[] = [];
    for (const [pool, amount] of this.idleSupplyMap.entries()) {
      if (amount > 0n) out.push({ pool, amount: parseTokenAmount(amount) });
    }
    return out;
  }

  get loan(): LoanSnapshot | null {
    return this.activeLoan;
  }

  setLoan(loan: LoanSnapshot | null): void {
    this.activeLoan = loan;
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
    for (const [pool, supplied] of [...this.idleSupplyMap.entries()]) {
      if (supplied > 0n) {
        this.balance += supplied;
      }
      this.idleSupplyMap.delete(pool);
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

  /** Applies the checks of `execute_open` in contracts/mandate/src/lib.rs, in its order. */
  private checkOpen(limits: Limits, intent: Extract<Intent, { kind: "open" }>): void {
    const { notional, margin, fundFrom } = intent;
    if (this.currentLifecycle !== "Active") throw mandateError(3);
    if (this.currentMode !== "Normal") throw mandateError(4);
    if (this.currentLedger && this.currentLedger() >= limits.expiresAtLedger) throw mandateError(10);
    if (!limits.venues.some((v) => v.kind === "perp" && v.market === intent.market)) throw mandateError(6);
    if (notional <= 0n) throw mandateError(12);
    if (notional > limits.maxOrderNotional) throw mandateError(7);
    if (margin <= 0n || notional * LEVERAGE_BPS_DENOM > margin * BigInt(limits.maxLeverageBps)) {
      throw mandateError(8);
    }

    const required = margin + this.execFee;
    if (fundFrom) {
      const supplied = this.idleSupplyMap.get(fundFrom);
      if (supplied === undefined) throw mandateError(6);
      if (required > this.balance + supplied) throw mandateError(14);
    } else if (required > this.balance) {
      // The Mandate has no check here. The token contract fails the margin transfer.
      throw new SimulationError(`Token transfer failed: need ${required}, have ${this.balance}`, "");
    }

    // The contract checks this after the fill, then reverts the fill.
    const held = this.openPositions.get(intent.side)?.notional ?? 0n;
    if (held + notional > limits.maxPositionNotional) throw mandateError(9);
  }

  async execute(
    mandate: Mandate,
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

    if (intent.kind === "supply-idle") {
      if (this.currentLifecycle !== "Active" || this.currentMode !== "Normal") {
        throw new Error(`Simulated Mandate forbids supply_idle in mode=${this.currentMode}`);
      }
      if (intent.amount <= 0n || intent.amount > this.balance) {
        throw new Error(`Simulated Mandate insufficient balance for supply_idle`);
      }
      this.balance -= intent.amount;
      this.idleSupplyMap.set(
        intent.pool,
        (this.idleSupplyMap.get(intent.pool) ?? 0n) + intent.amount,
      );
      return { kind: "simulated", fillPrice: tick.price };
    }

    if (intent.kind === "recall-idle") {
      if (this.currentLifecycle === "Unwound") {
        throw new Error("Simulated Mandate is Unwound, cannot recall_idle");
      }
      const cur = this.idleSupplyMap.get(intent.pool) ?? 0n;
      if (cur <= 0n) {
        throw new Error(`Simulated Mandate has no idle supply in ${intent.pool}`);
      }
      const amt = intent.amount === "all" || intent.amount >= cur ? cur : intent.amount;
      const next = cur - amt;
      if (next <= 0n) this.idleSupplyMap.delete(intent.pool);
      else this.idleSupplyMap.set(intent.pool, next);
      this.balance += amt;
      return { kind: "simulated", fillPrice: tick.price };
    }

    if (intent.kind === "refinance") {
      if (this.currentLifecycle !== "Active" || this.currentMode !== "Normal") {
        throw new Error(`Simulated Mandate forbids refinance in mode=${this.currentMode}`);
      }
      if (!this.activeLoan) {
        throw new Error("Simulated Mandate has no loan to refinance");
      }
      this.activeLoan = { ...this.activeLoan, pool: intent.toPool };
      return { kind: "simulated", fillPrice: tick.price };
    }

    if (intent.kind === "open") {
      this.checkOpen(mandate.limits, intent);
      const required = intent.margin + this.execFee;
      if (intent.fundFrom && required > this.balance) {
        const cur = this.idleSupplyMap.get(intent.fundFrom) ?? 0n;
        const shortfall = required - this.balance;
        const next = cur - shortfall;
        if (next <= 0n) this.idleSupplyMap.delete(intent.fundFrom);
        else this.idleSupplyMap.set(intent.fundFrom, next);
        this.balance += shortfall;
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

export class ShadowVenueAdapter extends SimulatedVenueAdapter {
  override async execute(...args: Parameters<SimulatedVenueAdapter["execute"]>): Promise<Outcome> {
    const result = await super.execute(...args);
    if (result.kind !== "simulated") throw new Error("Expected a virtual fill");
    return { kind: "shadow", hypotheticalFill: result.fillPrice };
  }
}
