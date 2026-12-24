import { describe, expect, it } from "vitest";
import { createFreshReader } from "./refresh.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("createFreshReader", () => {
  it("gives a caller that arrives mid-read the state from after its own change", async () => {
    let chain = "before";
    let seen = "";
    const gates = [deferred(), deferred()];
    let reads = 0;
    const reader = createFreshReader(async () => {
      const snapshot = chain;
      await gates[reads++]!.promise;
      seen = snapshot;
    });

    const poll = reader.refresh();
    chain = "after";
    const first = reader.refresh();
    const second = reader.refresh();

    gates[0]!.resolve();
    await poll;
    expect(seen).toBe("before");
    gates[1]!.resolve();
    await Promise.all([first, second]);
    expect(seen).toBe("after");
    expect(reads).toBe(2);
    expect(reader.busy).toBe(false);
  });

  it("still runs the follow-up when the read in flight fails", async () => {
    let reads = 0;
    const reader = createFreshReader(async () => {
      reads += 1;
      if (reads === 1) throw new Error("rpc down");
    });
    const failing = reader.refresh();
    const next = reader.refresh();
    await expect(failing).rejects.toThrow("rpc down");
    await next;
    expect(reads).toBe(2);
  });
});
