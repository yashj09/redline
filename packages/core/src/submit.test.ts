import { Account, Keypair, Networks, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StellarClient } from "./stellar.js";

const START = 1_798_000_000;
const HASH = "a".repeat(64);
const seconds = () => Date.now() / 1_000 - START;
/** Null while the RPC server does not answer at all. */
type Chain = (after: number) => "SUCCESS" | "NOT_FOUND" | null;

let sends: number;
/** Signs a transaction good for 120 seconds, sends it, and says how it ended and when. */
async function submit(chain: Chain, send: () => Promise<unknown> = async () => ({ status: "PENDING", hash: HASH })) {
  const key = Keypair.random();
  const signed = new TransactionBuilder(new Account(key.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.bumpSequence({ bumpTo: "5" })).setTimeout(120).build();
  signed.sign(key);
  vi.spyOn(rpc.Server.prototype, "sendTransaction").mockImplementation(async () => {
    sends += 1;
    return (await send()) as never;
  });
  vi.spyOn(rpc.Server.prototype, "getTransaction").mockImplementation(async () => {
    const status = chain(seconds());
    if (!status) throw new TypeError("fetch failed");
    return { status, latestLedgerCloseTime: Math.floor(Date.now() / 1_000), ledger: 7, events: { contractEventsXdr: [] } } as never;
  });
  const ended = new StellarClient().submitSignedXdr(signed.toXDR()).then(
    ({ status, error }) => ({ status, error }),
    (error: Error) => ({ status: "THROWN", error: `${error.name}: ${error.message}` }),
  ).then((result) => ({ ...result, after: seconds() }));
  await vi.runAllTimersAsync();
  return ended;
}

beforeEach(() => {
  sends = 0;
  vi.useFakeTimers({ now: START * 1_000 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("waits for a transaction that lands late, for as long as it still can", async () => {
  expect(await submit((after) => (after < 110 ? "NOT_FOUND" : "SUCCESS"))).toMatchObject({ status: "SUCCESS" });
});

it("calls it failed only once a ledger has closed after its time bound", async () => {
  const { status, error, after } = await submit(() => "NOT_FOUND");
  expect([status, error]).toEqual(["FAILED", expect.stringMatching(/^Transaction NOT_FOUND/)]);
  expect(after).toBeGreaterThan(120);
  expect(after).toBeLessThan(130);
});

it("rides out a server that is away for a while", async () => {
  expect(await submit((after) => (after < 60 ? null : "SUCCESS"))).toMatchObject({ status: "SUCCESS" });
});

it("says it does not know when nobody ever answers", async () => {
  expect(await submit(() => null)).toMatchObject({ status: "THROWN", error: expect.stringMatching(/outcome unknown/i) });
});

it("sends the same transaction again after a lost reply, and believes the ledger over a second refusal", async () => {
  let first = true;
  const send = async () => {
    if (first) {
      first = false;
      throw new TypeError("fetch failed");
    }
    return { status: "ERROR", hash: HASH };
  };
  expect(await submit((after) => (after < 5 ? "NOT_FOUND" : "SUCCESS"), send)).toMatchObject({ status: "SUCCESS" });
  expect(sends).toBe(2);
});

it("reports a refusal at the door at once", async () => {
  expect(await submit(() => "NOT_FOUND", async () => ({ status: "ERROR", hash: HASH }))).toMatchObject({ status: "FAILED", after: 0 });
});
