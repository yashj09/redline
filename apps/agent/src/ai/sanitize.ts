const STELLAR_KEY_OR_ADDR_RE = /\b[GCS][A-Z2-7]{55}\b/g;
const HEX_64_RE = /\b[0-9a-f]{64}\b/gi;
const SHORT_ADDR_RE = /\b[GCS][A-Z2-7]{3,}(?:\.{3}|…)[A-Z2-7]*/g;

export function sanitizeForModel(text: string): string {
  return text
    .replace(STELLAR_KEY_OR_ADDR_RE, "[venue]")
    .replace(SHORT_ADDR_RE, "[venue]")
    .replace(HEX_64_RE, "[tx]");
}
