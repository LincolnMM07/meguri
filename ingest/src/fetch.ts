/**
 * 仕入れ（夜の処理の 1〜2 にあたる部分。今はPCで手動で流す）
 *
 *  1. OpenStreetMap（Overpass API）から、範囲内で Wikidata の ID が付いた寺社・名所を取る
 *  2. Wikidata（wbgetentities）から、その事実（成立年・創設者・文化財など）を取る
 *  3. 事実に出てくる項目（例：「国宝」）の日英の名前を取る
 *  4. Wikipedia の版の番号を取る（変わったら作り直すため）
 *
 * 取ったものは ingest/cache/ にそのまま保存する。もう一度流しても、キャッシュがあれば外に取りに行かない
 * （--refresh で取り直す）。Wikidata の SPARQL は障害で止まりやすいので使わない。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AREAS, DEFAULT_AREA } from "./area.js";
import { CACHE, PROPS } from "./fetch-shared.js";


const UA = "Meguri/0.1 (portfolio prototype)";
const REFRESH = process.argv.includes("--refresh");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function http(url: string, init: RequestInit = {}): Promise<unknown> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(url, { ...init, headers: { "User-Agent": UA, ...(init.headers ?? {}) } });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      const wait = Number(res.headers.get("retry-after")) * 1000 || 10_000 * attempt;
      console.log(`  ${res.status}。${wait / 1000}秒待ってやり直します（${attempt}/5）`);
      await sleep(wait);
      continue;
    }
    throw new Error(`${res.status} ${url}\n${(await res.text()).slice(0, 300)}`);
  }
  throw new Error(`取得できませんでした: ${url}`);
}

async function cached<T>(name: string, get: () => Promise<T>): Promise<T> {
  const file = join(CACHE, name);
  if (!REFRESH && existsSync(file)) return JSON.parse(readFileSync(file, "utf-8")) as T;
  const data = await get();
  writeFileSync(file, JSON.stringify(data));
  return data;
}

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

type OsmElement = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: Record<string, string> };
type Entity = {
  id: string;
  lastrevid: number;
  labels?: Record<string, { value: string }>;
  sitelinks?: Record<string, { title: string }>;
  claims?: Record<string, Array<{ mainsnak: { snaktype: string; datavalue?: { value: unknown } }; references?: unknown[]; rank: string }>>;
};

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const area = AREAS[DEFAULT_AREA];
  const bbox = `${area.south},${area.west},${area.north},${area.east}`;

  // 1. OSM
  console.log(`1. OpenStreetMap から ${area.name_ja} の寺社・名所を取得`);
  const osm = await cached<{ elements: OsmElement[] }>(`osm_${DEFAULT_AREA}.json`, async () => {
    const q = `[out:json][timeout:90];
(
  nwr["amenity"="place_of_worship"]["wikidata"](${bbox});
  nwr["historic"]["wikidata"](${bbox});
  nwr["tourism"~"^(attraction|museum|viewpoint|gallery)$"]["wikidata"](${bbox});
  nwr["leisure"="garden"]["wikidata"](${bbox});
);
out center tags;`;
    return http("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: new URLSearchParams({ data: q }),
    }) as Promise<{ elements: OsmElement[] }>;
  });
  const qids = [...new Set(osm.elements.map((e) => e.tags.wikidata).filter((q) => /^Q\d+$/.test(q ?? "")))];
  console.log(`   ${osm.elements.length} 件（Wikidata の ID は ${qids.length} 件）`);

  // 2. Wikidata の事実
  console.log("2. Wikidata から事実を取得");
  const entities: Record<string, Entity> = {};
  for (const [i, part] of chunks(qids, 50).entries()) {
    const data = (await cached(`wd_entities_${DEFAULT_AREA}_${i}.json`, () =>
      http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
        action: "wbgetentities", ids: part.join("|"), props: "claims|labels|sitelinks|info",
        languages: "ja|en", sitefilter: "jawiki|enwiki", format: "json",
      })}`).then(async (d) => { await sleep(1000); return d; }),
    )) as { entities: Record<string, Entity> };
    Object.assign(entities, data.entities);
  }
  // 全言語の Wikipedia の数（人気の目安）は sitelinks を絞らずに数える必要があるので、数だけ別に取る
  const siteCounts: Record<string, number> = {};
  for (const [i, part] of chunks(qids, 50).entries()) {
    const data = (await cached(`wd_sitelinks_${DEFAULT_AREA}_${i}.json`, () =>
      http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
        action: "wbgetentities", ids: part.join("|"), props: "sitelinks", format: "json",
      })}`).then(async (d) => { await sleep(1000); return d; }),
    )) as { entities: Record<string, { sitelinks?: Record<string, unknown> }> };
    for (const [q, e] of Object.entries(data.entities)) {
      siteCounts[q] = Object.keys(e.sitelinks ?? {}).filter((k) => k.endsWith("wiki") && k !== "commonswiki").length;
    }
  }

  // 3. 事実に出てくる項目の日英の名前
  console.log("3. 項目の日英の名前を取得");
  const refQids = new Set<string>();
  for (const e of Object.values(entities)) {
    for (const p of Object.keys(PROPS)) {
      for (const c of e.claims?.[p] ?? []) {
        const v = c.mainsnak.datavalue?.value as { id?: string } | undefined;
        if (v?.id) refQids.add(v.id);
      }
    }
  }
  // 英語版 Wikipedia に記事があるかも一緒に取る（記事がない項目の英語名は質が低いことがあるので、英語の文には使わない）
  const labels: Record<string, { ja?: string; en?: string; enwiki?: boolean }> = {};
  for (const [i, part] of chunks([...refQids].sort(), 50).entries()) {
    const data = (await cached(`wd_labels2_${DEFAULT_AREA}_${i}.json`, () =>
      http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
        action: "wbgetentities", ids: part.join("|"), props: "labels|sitelinks", languages: "ja|en",
        sitefilter: "enwiki", format: "json",
      })}`).then(async (d) => { await sleep(1000); return d; }),
    )) as { entities: Record<string, Entity> };
    for (const [q, e] of Object.entries(data.entities)) {
      labels[q] = { ja: e.labels?.ja?.value, en: e.labels?.en?.value, enwiki: Boolean(e.sitelinks?.enwiki) };
    }
  }

  // 4. Wikipedia の版の番号
  console.log("4. Wikipedia の版の番号を取得");
  const revisions: Record<string, number> = {};
  for (const lang of ["ja", "en"] as const) {
    const titles = Object.values(entities).map((e) => e.sitelinks?.[`${lang}wiki`]?.title).filter(Boolean) as string[];
    for (const [i, part] of chunks(titles, 50).entries()) {
      const data = (await cached(`wp_${lang}_${DEFAULT_AREA}_${i}.json`, () =>
        http(`https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({
          action: "query", prop: "info", titles: part.join("|"), format: "json", formatversion: "2",
        })}`).then(async (d) => { await sleep(1000); return d; }),
      )) as { query: { pages: Array<{ title: string; lastrevid?: number }>; normalized?: Array<{ from: string; to: string }> } };
      for (const p of data.query.pages) if (p.lastrevid) revisions[`${lang}:${p.title}`] = p.lastrevid;
    }
  }

  writeFileSync(join(CACHE, `bundle_${DEFAULT_AREA}.json`), JSON.stringify({ area: DEFAULT_AREA, osm: osm.elements, entities, siteCounts, labels, revisions }));
  console.log(`完了：${Object.keys(entities).length} 件の事実を ingest/cache/bundle_${DEFAULT_AREA}.json に保存`);
}

main().catch((e) => { console.error(e); process.exit(1); });
