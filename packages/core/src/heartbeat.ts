import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  parseUnixSeconds,
  type ContractId,
  type LedgerSeq,
  type RunModeSpec,
  type TxHash,
  type UnixSeconds,
} from "./domain.js";
import type { MandateClient } from "./mandate.js";
import type { Signer, StellarClient } from "./stellar.js";

export interface HeartbeatRecord {
  readonly at: UnixSeconds;
  readonly mandate: ContractId;
  readonly ledger?: LedgerSeq;
  readonly txHash?: TxHash;
  readonly status: "SUCCESS" | "FAILED" | "SIMULATED";
  readonly error?: string;
}

export interface HeartbeatSink {
  append(record: HeartbeatRecord): void;
}

export class InMemoryHeartbeatSink implements HeartbeatSink {
  readonly records: HeartbeatRecord[] = [];
  append(record: HeartbeatRecord): void {
    this.records.push(record);
  }
}

export class JsonlHeartbeatSink implements HeartbeatSink {
  readonly filePath: string;
  constructor(filePath: string) {
    this.filePath = filePath;
    mkdirSync(dirname(filePath), { recursive: true });
  }
  append(record: HeartbeatRecord): void {
    appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, "utf8");
  }
}

export function heartbeatIntervalLedgers(heartbeatLedgers: number): number {
  return Math.max(1, Math.floor(heartbeatLedgers / 3));
}

export interface HeartbeatController {
  start(): void;
  stop(): Promise<void>;
  setSending(enabled: boolean): void;
  isSending(): boolean;
  records(): readonly HeartbeatRecord[];
}

export class NoopHeartbeatController implements HeartbeatController {
  private sending = true;
  start(): void {}
  async stop(): Promise<void> {}
  setSending(enabled: boolean): void {
    this.sending = enabled;
  }
  isSending(): boolean {
    return this.sending;
  }
  records(): readonly HeartbeatRecord[] {
    return [];
  }
}

export interface LiveHeartbeatOptions {
  readonly stellar: StellarClient;
  readonly mandateClient: MandateClient;
  readonly agentSigner: Signer;
  readonly heartbeatLedgers: number;
  readonly initialLastHeartbeatLedger: LedgerSeq;
  readonly sink?: HeartbeatSink;
  readonly pollIntervalMs?: number;
  readonly sendOnStart?: boolean;
  readonly onHeartbeat?: (record: HeartbeatRecord) => void;
}

export class LiveHeartbeatController implements HeartbeatController {
  private readonly stellar: StellarClient;
  private readonly mandateClient: MandateClient;
  private readonly agentSigner: Signer;
  private readonly intervalLedgers: number;
  private readonly sink?: HeartbeatSink;
  private readonly pollIntervalMs: number;
  private readonly sendOnStart: boolean;
  private readonly onHeartbeat?: (record: HeartbeatRecord) => void;
  private readonly history: HeartbeatRecord[] = [];

  private lastHeartbeatLedger: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private inflight: Promise<void> | null = null;
  private stopped = false;
  private sending = true;

  constructor(options: LiveHeartbeatOptions) {
    this.stellar = options.stellar;
    this.mandateClient = options.mandateClient;
    this.agentSigner = options.agentSigner;
    this.intervalLedgers = heartbeatIntervalLedgers(options.heartbeatLedgers);
    this.lastHeartbeatLedger = options.initialLastHeartbeatLedger;
    this.sink = options.sink;
    // Check roughly every 5 seconds so ledgers (~5s each) trigger promptly without hammering RPC.
    this.pollIntervalMs = options.pollIntervalMs ?? 5_000;
    this.sendOnStart = options.sendOnStart ?? true;
    this.onHeartbeat = options.onHeartbeat;
  }

  records(): readonly HeartbeatRecord[] {
    return this.history;
  }

  isSending(): boolean {
    return this.sending;
  }

  setSending(enabled: boolean): void {
    this.sending = enabled;
    if (enabled && this.timer && !this.stopped) {
      this.trigger(true);
    }
  }

  private record(rec: HeartbeatRecord): void {
    this.history.push(rec);
    this.sink?.append(rec);
    this.onHeartbeat?.(rec);
  }

  private async checkAndBeat(force = false): Promise<void> {
    if (this.stopped || !this.sending) return;
    try {
      const { sequence } = await this.stellar.latestLedger();
      if (!force && sequence - this.lastHeartbeatLedger < this.intervalLedgers) {
        return;
      }
      const res = await this.mandateClient.heartbeat(this.agentSigner);
      if (res.status === "SUCCESS") {
        this.lastHeartbeatLedger = res.ledger ?? sequence;
      }
      this.record({
        at: parseUnixSeconds(Math.floor(Date.now() / 1000)),
        mandate: this.mandateClient.id,
        ledger: res.ledger ?? sequence,
        txHash: res.txHash,
        status: res.status,
        ...(res.error ? { error: res.error } : {}),
      });
    } catch (err) {
      this.record({
        at: parseUnixSeconds(Math.floor(Date.now() / 1000)),
        mandate: this.mandateClient.id,
        status: "FAILED",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private trigger(force = false): void {
    if (this.stopped || !this.sending || this.inflight) return;
    this.inflight = this.checkAndBeat(force).finally(() => {
      this.inflight = null;
    });
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.trigger(this.sendOnStart);
    this.timer = setInterval(() => this.trigger(false), this.pollIntervalMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inflight) {
      await this.inflight;
    }
  }
}

export interface CreateHeartbeatOptions {
  readonly live?: LiveHeartbeatOptions;
}

export const HEARTBEAT_REGISTRY: Readonly<
  Record<RunModeSpec["execution"], (opts: CreateHeartbeatOptions) => HeartbeatController>
> = {
  simulated: () => new NoopHeartbeatController(),
  none: () => new NoopHeartbeatController(),
  testnet: (opts) => {
    if (!opts.live) {
      throw new Error("Testnet heartbeat controller requires live options");
    }
    return new LiveHeartbeatController(opts.live);
  },
};

export function createHeartbeatController(
  execution: RunModeSpec["execution"],
  options: CreateHeartbeatOptions = {},
): HeartbeatController {
  return HEARTBEAT_REGISTRY[execution](options);
}
