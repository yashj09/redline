import { Networks } from "@stellar/stellar-sdk";
import { expect, it, vi } from "vitest";
import { ReadOnlyRpc } from "./mainnet.js";
import { StellarClient } from "./stellar.js";

it("rejects writes and unknown RPC methods before transport even after a cast", async () => {
  const transport = vi.fn();
  const rpc = new ReadOnlyRpc("mainnet", transport);
  for (const method of ["sendTransaction", "other", "constructor"]) {
    await expect(rpc.request(method as never)).rejects.toThrow("Read-only RPC rejected");
  }
  expect(transport).not.toHaveBeenCalled();
});

it.each([Networks.PUBLIC, "another network"])("blocks submission before XDR decoding on %s", async networkPassphrase => {
  const client = new StellarClient({ networkPassphrase });
  const send = vi.spyOn(client.server, "sendTransaction");
  await expect(client.submitSignedXdr("unused")).rejects.toThrow("testnet");
  expect(send).not.toHaveBeenCalled();
});
