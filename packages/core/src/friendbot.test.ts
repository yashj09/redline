import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseAccountId } from "./domain.js";
import { fundFriendbot } from "./stellar.js";

const account = parseAccountId(Keypair.random().publicKey());
const reply = (status: number, body = "") => () => Promise.resolve(new Response(body, { status }));

async function fund(...replies: (() => Promise<Response>)[]) {
  const fetchFn = vi.fn<typeof fetch>();
  for (const r of replies) fetchFn.mockImplementationOnce(r);
  vi.stubGlobal("fetch", fetchFn);
  const outcome = fundFriendbot(account).then(() => "funded", (err: Error) => err.message);
  await vi.runAllTimersAsync();
  return { outcome: await outcome, calls: fetchFn.mock.calls.length };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("retries server and network errors until the account is funded", async () => {
  const dropped = () => Promise.reject(new TypeError("fetch failed"));
  expect(await fund(reply(500), dropped, reply(200))).toEqual({ outcome: "funded", calls: 3 });
});

it("accepts an account that an earlier attempt already funded", async () => {
  const already = reply(400, "account already funded to starting balance");
  expect(await fund(reply(504), already)).toEqual({ outcome: "funded", calls: 2 });
});

it("fails at once on a rejected request and gives up after four server errors", async () => {
  expect(await fund(reply(400, "bad address"))).toMatchObject({ calls: 1, outcome: expect.stringContaining("bad address") });
  expect(await fund(...Array(5).fill(reply(500, "down")))).toMatchObject({ calls: 4, outcome: expect.stringContaining("500 down") });
});
