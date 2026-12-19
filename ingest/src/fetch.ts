/**
 * 仕入れ（夜の処理の 1〜2 にあたる部分。今はPCで手動で流す）
 *
 *  1. OpenStreetMap（Overpass API）から、県の中で Wikidata の ID が付いた寺社・名所を取る
 *     県を小さな四角（タイル）に分けて、1つずつ間をあけて問い合わせる（まとめて聞くと断られる）
 *  2. 出発地点の駅の位置を、OpenStreetMap から名前で引く
 *  3. Wikidata（wbgetentities）から、その事実（成立年・創設者・文化財など）を取る
 *  4. 事実に出てくる項目（例：「国宝」）の日英の名前を取る
 *  5. Wikipedia の版の番号を取る（変わったら作り直すため）
 *
 * 途中で止まっても、続きから取れる：タイルは1つずつ、Wikidata・Wikipedia は ID ごとに
 * ingest/cache/ に貯めていき、もう持っているものは取りに行かない（--refresh で取り直す）。
 * Wikidata の SPARQL は障害で止まりやすいので使わない。
 *
 * 使い方：npm run fetch -w ingest [-- 地域 ...]（省略すると ACTIVE_AREAS のすべて）
 *
 * --pbf=<ファイル>：Overpass に問い合わせず、地図ファイル（Geofabrik の .osm.pbf）から
 *   scripts/pbf_extract.py で取り出したもの（.json）を使う。広い地域を取るときはこちら（相手のサーバーに負担をかけない）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIVE_AREAS, AREAS, insidePolygon, tilesOf, tileTouches, type AreaId, type Geo } from "./area.js";
import { CACHE, PROPS } from "./fetch-shared.js";

// Wikimedia の決まりにより、連絡先（公開ページ）を名乗る
const UA = "Meguri/0.2 (https://d3q2pdl2rn8h1g.cloudfront.net; portfolio prototype; small batched requests)";
const REFRESH = process.argv.includes("--refresh");
const PBF = process.argv.find((a) => a.startsWith("--pbf="))?.slice(6);
let pbfCache: { source: string; elements: OsmElement[] } | null = null;
const OVERPASS_GAP_MS = 4000;
const WIKI_GAP_MS = 2000; // 1秒だと Wikipedia から 429（速すぎる）が返ることがあった（2026-12-19）

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Overpass の公開サーバー。いちばん上が本家。混んでいて断られたら、次のサーバーで聞き直す
 * （どれも同じ OpenStreetMap のデータを配っている公開ミラー）
 */
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
let overpassIdx = 0;
async function overpass(query: string, rounds = 3): Promise<{ elements: OsmElement[]; remark?: string }> {
  for (let attempt = 1; attempt <= OVERPASS.length * rounds; attempt++) {
    const url = OVERPASS[overpassIdx % OVERPASS.length];
    try {
      const res = await fetch(url, { method: "POST", body: new URLSearchParams({ data: query }), headers: { "User-Agent": UA }, signal: AbortSignal.timeout(180_000) });
      if (res.ok) {
        const data = (await res.json()) as { elements: OsmElement[]; remark?: string };
        // 時間切れなどで途中までしか返ってこないことがある。そのときは使わない
        if (data.remark && /error|timed out|runtime/i.test(data.remark)) throw new Error(data.remark);
        return data;
      }
      if (res.status !== 429 && res.status < 500) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      console.log(`  ${new URL(url).hostname}：${res.status}。次のサーバーで聞き直します`);
    } catch (e) {
      console.log(`  ${new URL(url).hostname}：${(e as Error).message.slice(0, 120)}。次のサーバーで聞き直します`);
    }
    overpassIdx++;
    await sleep(attempt % OVERPASS.length === 0 ? 30_000 : OVERPASS_GAP_MS);
  }
  throw new Error("Overpass のどのサーバーからも取得できませんでした");
}

async function http(url: string, init: RequestInit = {}): Promise<unknown> {
  for (let attempt = 1; attempt <= 6; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, headers: { "User-Agent": UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(180_000) });
    } catch (e) {
      console.log(`  通信エラー（${(e as Error).message}）。${15 * attempt}秒待ってやり直します（${attempt}/6）`);
      await sleep(15_000 * attempt);
      continue;
    }
    if (res.ok) {
      const data = (await res.json()) as { error?: { code?: string } };
      // Wikidata は混んでいると 200 のまま「maxlag」を返すことがある。そのときは待つ
      // （maxlag は書き込みをする bot 向けの合図。ここは読むだけなので付けていないが、念のため）
      if (data?.error?.code === "maxlag") {
        console.log(`  Wikidata が混んでいます。${5 * attempt}秒待ちます（${attempt}/6）`);
        await sleep(5000 * attempt);
        continue;
      }
      return data;
    }
    if (res.status === 429 || res.status === 504 || res.status >= 500) {
      const wait = Number(res.headers.get("retry-after")) * 1000 || 20_000 * attempt;
      console.log(`  ${res.status}。${wait / 1000}秒待ってやり直します（${attempt}/6）`);
      await sleep(wait);
      continue;
    }
    throw new Error(`${res.status} ${url.slice(0, 200)}\n${(await res.text()).slice(0, 300)}`);
  }
  throw new Error(`取得できませんでした: ${url.slice(0, 200)}`);
}

const readJson = <T>(file: string, fallback: T): T => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf-8")) as T) : fallback);
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** ID ごとに貯める入れ物。1回取るたびにファイルに書くので、止まっても取った分は残る */
function store<V>(name: string) {
  const file = join(CACHE, name);
  const data: Record<string, V> = REFRESH ? {} : readJson(file, {});
  return {
    data,
    missing: (ids: string[]) => ids.filter((id) => !(id in data)),
    save: () => writeFileSync(file, JSON.stringify(data)),
  };
}

/**
 * 県の境界を OpenStreetMap の地名検索（Nominatim）から1回だけ取って、保存しておく。
 * 取ったものが本当にその県か（ISO のコード）を確かめてから使う
 */
async function prefBoundary(areaId: string, nameJa: string, iso: string): Promise<Geo> {
  const file = join(CACHE, `boundary_${areaId}.json`);
  if (existsSync(file)) return readJson(file, null as unknown as Geo);
  const data = (await http(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({
    q: nameJa, format: "json", polygon_geojson: "1", polygon_threshold: "0.0005", limit: "1", addressdetails: "1", "accept-language": "ja",
  })}`)) as Array<{ geojson: Geo; address?: Record<string, string>; class?: string; display_name: string }>;
  const hit = data[0];
  if (!hit || hit.class !== "boundary" || hit.address?.["ISO3166-2-lvl4"] !== iso || !/Polygon/.test(hit.geojson.type)) {
    throw new Error(`${nameJa} の境界が取れませんでした（${hit?.display_name ?? "なし"}、${hit?.address?.["ISO3166-2-lvl4"] ?? "?"}）`);
  }
  writeFileSync(file, JSON.stringify(hit.geojson));
  return hit.geojson;
}
export type OsmElement = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: Record<string, string> };
type Claim = { mainsnak: { snaktype: string; datavalue?: { value: unknown } }; references?: unknown[]; rank: string };
export type Entity = {
  id: string;
  lastrevid: number;
  labels?: Record<string, { value: string }>;
  sitelinks?: Record<string, { title: string }>;
  claims?: Record<string, Claim[]>;
};
/** 使う部分だけを残す（全部持つと、県全体で何十MBにもなるため） */
// P361（〜の一部）：寺社の本殿や門のように、別の名所の一部であるものを見分けるのに使う
const KEEP_CLAIMS = ["P31", "P361", "P625", ...Object.keys(PROPS)];
function slim(e: Entity & { missing?: string }): Entity | null {
  if (e.missing !== undefined) return null;
  const claims: Record<string, Claim[]> = {};
  for (const p of KEEP_CLAIMS) {
    if (e.claims?.[p]) claims[p] = e.claims[p].map((c) => ({ mainsnak: c.mainsnak, rank: c.rank, references: c.references?.length ? [1] : undefined }));
  }
  const sitelinks: Record<string, { title: string }> = {};
  for (const k of ["jawiki", "enwiki"]) if (e.sitelinks?.[k]) sitelinks[k] = { title: e.sitelinks[k].title };
  return { id: e.id, lastrevid: e.lastrevid, labels: e.labels, sitelinks, claims };
}

type Box = { id: string; south: number; west: number; north: number; east: number };
/**
 * 1つの四角の名所を取る。名所が多くて重い四角（京都市の中心など）は、何度も断られたら4つに分けて聞き直す。
 * 分けた四角も1つずつ保存するので、途中で止まっても続きから取れる
 */
/**
 * 問い合わせは2つに分けて、別々に保存する（あとから種類を足しても、前に取った分を取り直さなくてよいように）
 * - base：寺社・史跡・観光地・博物館・庭園
 * - extra（2026-12-19 に足した）：宗教の土地だけで登録された寺社（伏見稲荷大社など）、文化財の印だけのもの（延暦寺など）、名のある橋（四条大橋・宇治橋など）
 */
const LAYERS = [
  { key: "base", lines: (b: string) => [
    `nwr["amenity"="place_of_worship"]["wikidata"](${b});`,
    `nwr["historic"]["wikidata"](${b});`,
    `nwr["tourism"~"^(attraction|museum|viewpoint|gallery)$"]["wikidata"](${b});`,
    `nwr["leisure"="garden"]["wikidata"](${b});`,
  ] },
  { key: "extra", lines: (b: string) => [
    `nwr["landuse"="religious"]["wikidata"](${b});`,
    `nwr["heritage"]["wikidata"](${b});`,
    `nwr["man_made"="bridge"]["wikidata"](${b});`,
    // 公園の印だけのもの（兼六園など）。入れるのは文化財の指定があるものだけ（load.ts で決める）
    `nwr["leisure"="park"]["wikidata"](${b});`,
  ] },
] as const;
type Layer = { key: string; lines: (b: string) => string[] };
/** まだ何も取っていない四角は、2つをまとめて1回で聞く（問い合わせの回数を半分にするため）。結果は base 側に保存する */
const ALL_LAYERS: Layer = { key: "all", lines: (b) => LAYERS.flatMap((l) => l.lines(b)) };
const layerDir = (l: { key: string }, areaId: string) => join(CACHE, l.key === "base" ? `osm_${areaId}` : `osm_${l.key}_${areaId}`);

async function tileElements(t: Box, depth: number, layer: Layer): Promise<OsmElement[]> {
  const file = join(CACHE, "osm_parts", `${layer.key === "base" ? "" : layer.key + "_"}${t.id}.json`);
  if (depth > 0 && !REFRESH && existsSync(file)) return readJson(file, { elements: [] as OsmElement[] }).elements;
  const bbox = `${t.south},${t.west},${t.north},${t.east}`;
  const q = `[out:json][timeout:120];
(
  ${layer.lines(bbox).join("\n  ")}
);
out center tags;`;
  try {
    const els = (await overpass(q, depth >= 2 ? 4 : 2)).elements;
    if (depth > 0) { mkdirSync(join(CACHE, "osm_parts"), { recursive: true }); writeFileSync(file, JSON.stringify({ elements: els })); }
    return els;
  } catch (e) {
    if (depth >= 2) throw e;
    console.log(`  四角 ${t.id} は重いので、4つに分けて聞き直します`);
    const midLat = Math.round(((t.south + t.north) / 2) * 1000) / 1000, midLon = Math.round(((t.west + t.east) / 2) * 1000) / 1000;
    const parts: Box[] = [
      { id: `${t.id}-a`, south: t.south, west: t.west, north: midLat, east: midLon },
      { id: `${t.id}-b`, south: t.south, west: midLon, north: midLat, east: t.east },
      { id: `${t.id}-c`, south: midLat, west: t.west, north: t.north, east: midLon },
      { id: `${t.id}-d`, south: midLat, west: midLon, north: t.north, east: t.east },
    ];
    const out = new Map<string, OsmElement>();
    for (const p of parts) {
      await sleep(OVERPASS_GAP_MS);
      for (const el of await tileElements(p, depth + 1, layer)) out.set(`${el.type}/${el.id}`, el);
    }
    return [...out.values()];
  }
}

async function fetchArea(areaId: AreaId) {
  const area = AREAS[areaId];
  const t0 = Date.now();
  const stats: Record<string, number> = {};
  // 県の境界（形）。Overpass で境界ごと絞ると重くて断られやすいので、四角で取ってから手元で内側だけを残す
  const boundary = await prefBoundary(areaId, area.name_ja, area.iso);
  const inside = (e: OsmElement) => {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    return lat != null && lon != null && insidePolygon(boundary, lon, lat);
  };

  // 1. OSM：タイルごと
  const elements = new Map<string, OsmElement>();
  let fetchedTiles = 0;
  if (PBF) {
    // 地図ファイルから取り出したもの（日本全体）から、県の中だけを残す
    // ファイルが見つからないまま進むと、名所が0件の束ねで上書きしてしまうので、ここで止める
    if (!existsSync(PBF)) throw new Error(`地図ファイルから取り出したものが見つかりません：${PBF}（ingest フォルダからの場所で書いてください）`);
    pbfCache ??= readJson(PBF, { source: "", elements: [] as OsmElement[] });
    if (pbfCache.elements.length === 0) throw new Error(`地図ファイルから取り出したものが空です：${PBF}`);
    console.log(`1. 地図ファイル（${pbfCache.source}）から ${area.name_ja} の寺社・名所を取り出す`);
    for (const e of pbfCache.elements) if (inside(e)) elements.set(`${e.type}/${e.id}`, e);
    stats.osmSource = 1;
  } else {
    // 四角に分ける（地図ファイルを使うときは要らない。東京都は小笠原まで入るので、四角がとても多くなる）
    const allTiles = tilesOf(area);
    const tiles = allTiles.filter((t) => tileTouches(boundary, t));
    console.log(`1. OpenStreetMap から ${area.name_ja} の寺社・名所を取得（${tiles.length} タイル。県に掛からない ${allTiles.length - tiles.length} タイルは飛ばす）`);
    for (const l of LAYERS) mkdirSync(layerDir(l, areaId), { recursive: true });
    for (const [i, t] of tiles.entries()) {
      const files = LAYERS.map((l) => join(layerDir(l, areaId), `${t.id}.json`));
      const missing = LAYERS.filter((_, k) => REFRESH || !existsSync(files[k]));
      if (missing.length === LAYERS.length) {
        // どちらもまだ：まとめて1回で聞き、base 側に全部、extra 側には空を保存する
        if (fetchedTiles++ > 0) await sleep(OVERPASS_GAP_MS);
        const els = await tileElements(t, 0, ALL_LAYERS);
        writeFileSync(files[0], JSON.stringify({ elements: els }));
        writeFileSync(files[1], JSON.stringify({ elements: [] }));
        console.log(`   タイル ${i + 1}/${tiles.length}（${t.id}）：${els.length} 件`);
      } else {
        for (const layer of missing) {
          if (fetchedTiles++ > 0) await sleep(OVERPASS_GAP_MS);
          const els = await tileElements(t, 0, layer);
          writeFileSync(files[LAYERS.indexOf(layer)], JSON.stringify({ elements: els }));
          console.log(`   ${layer.key} タイル ${i + 1}/${tiles.length}（${t.id}）：${els.length} 件`);
        }
      }
      // base を先に入れるので、同じ OSM の要素は base の方が残る
      for (const f of files) for (const e of readJson(f, { elements: [] as OsmElement[] }).elements) {
        if (inside(e) && !elements.has(`${e.type}/${e.id}`)) elements.set(`${e.type}/${e.id}`, e);
      }
    }
  }
  // 1b. 地図ファイルに Wikidata の印がない名所（100名城の一部など）を、Wikidata の座標で足す（data/extra_places.json）
  const extra = readJson<{ places: Array<{ wikidata: string; name: string; list: string }> }>(join(import.meta.dirname, "../data/extra_places.json"), { places: [] });
  const have = new Set([...elements.values()].map((e) => e.tags.wikidata));
  const extraTodo = extra.places.filter((p) => !have.has(p.wikidata));
  if (extraTodo.length) {
    const coords = store<{ lat: number; lon: number } | null>("wd_extra_coords.json");
    for (const part of chunks(coords.missing(extraTodo.map((p) => p.wikidata)), 50)) {
      const data = (await http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
        action: "wbgetentities", ids: part.join("|"), props: "claims", format: "json",
      })}`)) as { entities: Record<string, Entity> };
      for (const q of part) {
        const c = data.entities[q]?.claims?.P625?.find((x) => x.rank !== "deprecated")?.mainsnak.datavalue?.value as { latitude: number; longitude: number } | undefined;
        coords.data[q] = c ? { lat: c.latitude, lon: c.longitude } : null;
      }
      coords.save();
      await sleep(WIKI_GAP_MS);
    }
    let added = 0;
    for (const p of extraTodo) {
      const c = coords.data[p.wikidata];
      if (!c) continue;
      const el: OsmElement = { type: "wikidata", id: Number(p.wikidata.slice(1)), lat: c.lat, lon: c.lon, tags: { wikidata: p.wikidata, name: p.name, "meguri:list": p.list } };
      if (inside(el)) { elements.set(`wikidata/${el.id}`, el); added++; }
    }
    if (added) console.log(`   地図ファイルにない名所を Wikidata の座標で ${added} 件足した`);
    stats.extraPlaces = added;
  }
  const osm = [...elements.values()];
  const qids = [...new Set(osm.map((e) => e.tags.wikidata).filter((q) => /^Q\d+$/.test(q ?? "")))].sort();
  console.log(`   ${area.name_ja}の中は合計 ${osm.length} 件（Wikidata の ID は ${qids.length} 件）`);
  stats.osmElements = osm.length; stats.qids = qids.length;

  // 2. 出発地点の駅（Wikidata の駅の項目の座標。名前が合っていて、県の中にあることを確かめる）
  console.log("2. 出発地点の駅の位置を取得");
  const startsFile = join(CACHE, `starts_${areaId}.json`);
  type Found = Record<string, { lat: number; lon: number }>;
  let starts = REFRESH ? null : readJson<Found | null>(startsFile, null);
  const stIds = area.starts.map((s) => s.wikidata);
  if (!starts || stIds.some((q) => !(q in starts!))) {
    const data = (await http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
      action: "wbgetentities", ids: stIds.join("|"), props: "claims|labels", languages: "ja", format: "json",
    })}`)) as { entities: Record<string, Entity> };
    starts = {};
    for (const s of area.starts) {
      const e = data.entities[s.wikidata];
      const label = e?.labels?.ja?.value;
      const c = e?.claims?.P625?.find((x) => x.rank !== "deprecated")?.mainsnak.datavalue?.value as { latitude: number; longitude: number } | undefined;
      if (label !== s.wikidataLabel) throw new Error(`駅 ${s.wikidata} の名前が「${label}」で、「${s.wikidataLabel}」ではありません。area.ts を直してください`);
      if (!c) throw new Error(`駅「${label}」（${s.wikidata}）に座標がありません`);
      if (!insidePolygon(boundary, c.longitude, c.latitude)) throw new Error(`駅「${label}」が ${area.name_ja} の外にあります`);
      starts[s.wikidata] = { lat: Math.round(c.latitude * 1e5) / 1e5, lon: Math.round(c.longitude * 1e5) / 1e5 };
      console.log(`   ${label}：${starts[s.wikidata].lat}, ${starts[s.wikidata].lon}`);
    }
    writeFileSync(startsFile, JSON.stringify(starts, null, 2));
  }

  // 3. Wikidata の事実（全言語の Wikipedia の数＝人気の目安 も、ここで数える）
  const ent = store<Entity | null>(`wd_entities_${areaId}.json`);
  const siteCounts = store<number>(`wd_sitecounts_${areaId}.json`);
  const todo = ent.missing(qids);
  console.log(`3. Wikidata から事実を取得（あと ${todo.length} / ${qids.length} 件）`);
  for (const [i, part] of chunks(todo, 50).entries()) {
    const data = (await http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
      action: "wbgetentities", ids: part.join("|"), props: "claims|labels|sitelinks|info",
      languages: "ja|en", format: "json",
    })}`)) as { entities: Record<string, Entity & { missing?: string }> };
    for (const q of part) {
      const e = data.entities[q];
      ent.data[q] = e ? slim(e) : null;
      siteCounts.data[q] = Object.keys(e?.sitelinks ?? {}).filter((k) => k.endsWith("wiki") && k !== "commonswiki").length;
    }
    ent.save(); siteCounts.save();
    if ((i + 1) % 10 === 0) console.log(`   ${Math.min((i + 1) * 50, todo.length)} / ${todo.length}`);
    await sleep(WIKI_GAP_MS);
  }
  const entities: Record<string, Entity> = {};
  for (const q of qids) if (ent.data[q]) entities[q] = ent.data[q]!;

  // 3b. 別名（検索で使う。例：大坂城の別名「大阪城」）。日本語版 Wikipedia の記事があるもの（＝地図に出す候補）だけ
  const aliasStore = store<string[]>(`wd_aliases_${areaId}.json`);
  const aliasTodo = aliasStore.missing(qids.filter((q) => entities[q]?.sitelinks?.jawiki));
  console.log(`3b. Wikidata から別名を取得（あと ${aliasTodo.length} 件）`);
  for (const part of chunks(aliasTodo, 50)) {
    const data = (await http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
      action: "wbgetentities", ids: part.join("|"), props: "aliases", languages: "ja|en", format: "json",
    })}`)) as { entities: Record<string, { aliases?: Record<string, Array<{ value: string }>> }> };
    for (const q of part) {
      const a = data.entities[q]?.aliases ?? {};
      aliasStore.data[q] = [...new Set([...(a.ja ?? []), ...(a.en ?? [])].map((x) => x.value))].slice(0, 20);
    }
    aliasStore.save();
    await sleep(WIKI_GAP_MS);
  }
  const aliases: Record<string, string[]> = {};
  for (const q of qids) if (aliasStore.data[q]?.length) aliases[q] = aliasStore.data[q]!;

  // 4. 事実に出てくる項目の日英の名前
  // 英語版 Wikipedia に記事があるかも一緒に取る（記事がない項目の英語名は質が低いことがあるので、英語の文には使わない）
  const refQids = new Set<string>();
  for (const e of Object.values(entities)) {
    for (const p of Object.keys(PROPS)) {
      for (const c of e.claims?.[p] ?? []) {
        const v = c.mainsnak.datavalue?.value as { id?: string } | undefined;
        if (v?.id) refQids.add(v.id);
      }
    }
  }
  const labels = store<{ ja?: string; en?: string; enwiki?: boolean }>(`wd_labels_${areaId}.json`);
  const todoL = labels.missing([...refQids].sort());
  console.log(`4. 項目の日英の名前を取得（あと ${todoL.length} / ${refQids.size} 件）`);
  for (const part of chunks(todoL, 50)) {
    const data = (await http(`https://www.wikidata.org/w/api.php?${new URLSearchParams({
      action: "wbgetentities", ids: part.join("|"), props: "labels|sitelinks", languages: "ja|en",
      sitefilter: "enwiki", format: "json",
    })}`)) as { entities: Record<string, Entity> };
    for (const q of part) {
      const e = data.entities[q];
      labels.data[q] = { ja: e?.labels?.ja?.value, en: e?.labels?.en?.value, enwiki: Boolean(e?.sitelinks?.enwiki) };
    }
    labels.save();
    await sleep(WIKI_GAP_MS);
  }

  // 5. Wikipedia の版の番号
  const revisions: Record<string, number> = {};
  for (const lang of ["ja", "en"] as const) {
    const revs = store<number | null>(`wp_${lang}_${areaId}.json`);
    const titles = [...new Set(Object.values(entities).map((e) => e.sitelinks?.[`${lang}wiki`]?.title).filter(Boolean) as string[])].sort();
    const todoT = revs.missing(titles);
    console.log(`5. Wikipedia（${lang}）の版の番号を取得（あと ${todoT.length} / ${titles.length} 件）`);
    for (const part of chunks(todoT, 50)) {
      const data = (await http(`https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({
        action: "query", prop: "info", titles: part.join("|"), format: "json", formatversion: "2",
      })}`)) as { query: { pages: Array<{ title: string; lastrevid?: number }>; normalized?: Array<{ from: string; to: string }> } };
      const byTitle = new Map(data.query.pages.map((p) => [p.title, p.lastrevid ?? null]));
      for (const n of data.query.normalized ?? []) byTitle.set(n.from, byTitle.get(n.to) ?? null);
      for (const t of part) revs.data[t] = byTitle.get(t) ?? null;
      revs.save();
      await sleep(WIKI_GAP_MS);
    }
    for (const t of titles) if (revs.data[t]) revisions[`${lang}:${t}`] = revs.data[t]!;
  }

  const labelsOut: Record<string, { ja?: string; en?: string; enwiki?: boolean }> = {};
  for (const q of refQids) if (labels.data[q]) labelsOut[q] = labels.data[q];
  const counts: Record<string, number> = {};
  for (const q of qids) counts[q] = siteCounts.data[q] ?? 0;
  const bundleFile = join(CACHE, `bundle_${areaId}.json`);
  writeFileSync(bundleFile, JSON.stringify({ area: areaId, osm, entities, siteCounts: counts, labels: labelsOut, revisions, starts, aliases }));
  stats.entities = Object.keys(entities).length;
  stats.seconds = Math.round((Date.now() - t0) / 1000);
  // かかった時間などを残す（全国に広げられるかの判断に使う）。キャッシュから読んだ分は時間に入らない
  const statsFile = join(CACHE, `fetch_stats_${areaId}.json`);
  const prev = readJson<Array<Record<string, unknown>>>(statsFile, []);
  prev.push({ at: new Date().toISOString(), ...stats, tilesFetchedThisRun: fetchedTiles, wikidataBatchesThisRun: Math.ceil(todo.length / 50) });
  writeFileSync(statsFile, JSON.stringify(prev, null, 2));
  console.log(`完了：${stats.entities} 件の事実を ${bundleFile} に保存（この回 ${stats.seconds} 秒）`);
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const areas = (args.length ? args : ACTIVE_AREAS) as AreaId[];
  for (const a of areas) {
    if (!(a in AREAS)) throw new Error(`知らない地域です：${a}`);
    await fetchArea(a);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
