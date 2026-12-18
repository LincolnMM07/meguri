import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
/** 仕入れたものを置く場所 */
export const CACHE = join(HERE, "..", "cache");

/** 事実として使う Wikidata の項目 */
export const PROPS = {
  P31: "type",
  P571: "founded",
  P112: "founder",
  P1435: "heritage",
  P825: "deity",
  P149: "style",
  P361: "part_of",
} as const;
