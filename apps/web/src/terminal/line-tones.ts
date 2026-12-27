import type { Tag } from "@/app/log-lines";

export const LINE_TONES: Readonly<Record<Tag, string>> = {
  AGENT: "text-soft",
  TRADE: "text-gain",
  CHAIN: "text-foreground",
  BRAKE: "text-brake",
  PRICE: "text-brake",
  BEAT: "text-muted-foreground",
  YOU: "text-primary",
  OTHER: "text-muted-foreground",
};
