import { expect, it } from "vitest";
import type { Account } from "./account";
import { alsoSaves } from "./account-words";

const at = (status: Account["status"], needsYou: boolean) => alsoSaves({ status, needsYou } as Account);

it("says when saving a limit does more than move it", () => {
  expect(at("trading", false)).toBeNull();
  expect(at("stopped", false)).toMatchObject({ note: expect.stringMatching(/starts the agent again/), button: " and start" });
  expect(at("expired", true)).toMatchObject({ note: expect.stringMatching(/30 more days.*starts the agent again/), button: " and add 30 days" });
});
