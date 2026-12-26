import { hash } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

export const randomUUID = (): string => crypto.randomUUID();

export const randomBytes = (size: number): Buffer =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(size)));

export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw new Error(`Unsupported hash: ${algorithm}`);
  let input = Buffer.alloc(0);
  const digest = {
    update(data: string | Uint8Array) {
      input = Buffer.concat([input, Buffer.from(data as string)]);
      return digest;
    },
    digest: (encoding: "hex"): string => Buffer.from(hash(input)).toString(encoding),
  };
  return digest;
}
