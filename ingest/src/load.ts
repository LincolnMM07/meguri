/**
 * 倉庫に入れる（夜の処理の 2〜3、5 にあたる部分）
 *
 *  1. 仕入れたもの（ingest/cache/bundle_<地域>.json）から、スポット・出典・事実を作り、PostGIS に入れる
 *  2. 事実から ① 土台の文（日英）を作って、倉庫に入れる
 *  3. 倉庫から、配るファイルを書き出す（web/public/data/）
 *     - meta.json     地域・出発地点・テーマごとの数・区画の一覧（最初に1回だけ読む小さなファイル）
 *     - spots.pmtiles 地図に描く点（PMTiles。引いたとき用の「人気の上位」の層と、寄ったとき用の「全部」の層）。pmtiles.ts
 *     - cells/<区画>.json  解説・事実・写真。0.05度の区画ごと。名所を押したときに、その区画だけを読む
 *     → 本番では S3 に置いて CloudFront で配る。PMTiles は、ファイルの欲しい部分だけを読む（HTTP の Range）
 *
 * 件数が多いので、倉庫には1件ずつではなく、まとめて（unnest で配列ごと）入れる。
 */
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { VERIFIED_FILE, WORKS_FILE, PLACES_INDEX, type Verified, type WorksFile } from "./works.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { sslFor } from "../../api/src/db.js";
import { tagsOf, TAG_THEMES } from "../../api/src/route.js";
import { ACTIVE_AREAS, AREAS } from "./area.js";
import { CACHE, PROPS } from "./fetch-shared.js";
import { detectKind, notAVisitPlace, templateText, type Fact, type Kind } from "./templates.js";
import type { Entity, OsmElement } from "./fetch.js";
import { writePmtiles, type TilePoint } from "./pmtiles.js";
import { ENRICH_IMG, ENRICH_PV, ENRICH_WD, ENRICH_WP, type ImgInfo, type PageViews, type WdExtra, type WpExtract } from "./enrich.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "..", "web", "public", "data");
/** 区画の大きさ（度）。画面（web/src/main.ts）と同じ値にする */
export const CELL = 0.05;
// 全国にしたとき、0.1度・8件では全体図が1.4MB（圧縮して277KB）になったので、0.2度・5件にした（2026-12-19）
const OVERVIEW_CELL = 0.2;
const OVERVIEW_PER_CELL = 5;
export const cellKey = (lat: number, lon: number) => `${Math.floor(lat / CELL)}_${Math.floor(lon / CELL)}`;

type Bundle = {
  osm: OsmElement[];
  entities: Record<string, Entity>;
  siteCounts: Record<string, number>;
  labels: Record<string, { ja?: string; en?: string; enwiki?: boolean }>;
  revisions: Record<string, number>;
  starts: Record<string, { lat: number; lon: number }>;
  /** 別名（検索用）。古い束にはない */
  aliases?: Record<string, string[]>;
};

/** Wikidata の時刻（例："+1601-00-00T00:00:00Z"、精度 9＝年）から年を取り出す。年より粗いものは使わない */
function yearOf(v: unknown): string | null {
  const t = v as { time?: string; precision?: number };
  if (!t?.time || (t.precision ?? 0) < 9) return null;
  const m = /^\+(\d{1,4})-/.exec(t.time);
  return m ? String(Number(m[1])) : null;
}

/** 場所として扱わない分類：人間、世界遺産（まとまり）、名数、一覧、文化財の集まり */
// Q18247357 = 建物・構造物のグループ（例：古都京都の文化財）
const NOT_A_PLACE = new Set(["Q5", "Q9259", "Q1261026", "Q13406463", "Q17489160", "Q18247357"]);
/** 船の分類（船・戦艦・巡洋艦・軽巡洋艦・重巡洋艦・駆逐艦・潜水艦・航空母艦） */
const SHIP_TYPES = new Set(["Q11446", "Q182531", "Q104843", "Q778129", "Q1196071", "Q174736", "Q2811", "Q17205"]);

/** 2つの名前が同じものを指しているか（空白・全角半角・かっこ書きの違いは無視する） */
export function sameName(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const n = (x: string) => x.normalize("NFKC").replace(/\s+/g, "").replace(/\(.*?\)/g, "");
  return n(a) === n(b);
}

const wikiUrl = (lang: string, title: string) => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

type PlaceRow = {
  id: string; name_ja: string; name_en: string | null; kind: Kind; popularity: number; osm_ref: string; aliases: string | null;
  jawiki: string; enwiki: string | null; lon: number; lat: number;
  facts: Array<Omit<Fact, "id"> & { has_reference: boolean }>;
  sources: Array<{ kind: string; url: string; revision: number | null; license: string }>;
};

/**
 * Wikidata の読み方の決まり：「優先」の印が付いた値があれば、それだけを使う。なければ「普通」の値を全部使う。「非推奨」は使わない。
 * 例：首里城のできた年は 1400年（優先）と 1958年（普通。戦後に建て直した年）。優先を見ないと「1958年にできた」と書いてしまう
 */
function best<T extends { rank?: string }>(claims: T[] | undefined): T[] {
  const ok = (claims ?? []).filter((c) => c.rank !== "deprecated");
  const pref = ok.filter((c) => c.rank === "preferred");
  return pref.length ? pref : ok;
}

/** enrich.ts が取ったもの（なければ空。そのときは終わった記録を外せないので、注意を出す） */
/** OSM の営業時間・料金・サイト。OSM の名前と Wikidata の名前が同じとき（同じものを指しているとき）だけ使う */
const osmInfo = new Map<string, { hours?: string; fee?: string; checked?: string; website?: string }>();
const ended: Record<string, WdExtra> = existsSync(ENRICH_WD) ? JSON.parse(readFileSync(ENRICH_WD, "utf-8")) : (console.warn("⚠ enrich_wd.json がありません。npm run enrich を先に動かしてください"), {});

/**
 * 人気の目安：日本語版 Wikipedia で、この60日に記事が読まれた回数（enrich.ts）。
 * 回数は数十〜数十万と幅が広いので、対数にして 0〜100 にそろえる（全国でいちばん読まれた名所が 100）。
 * 取れていない名所は 0（Wikipedia が何語にあるか、という前の決め方とは混ぜない）
 */
const pageviews: Record<string, PageViews> = existsSync(ENRICH_PV) ? JSON.parse(readFileSync(ENRICH_PV, "utf-8")) : (console.warn("⚠ enrich_pv.json がありません。npm run enrich -w ingest -- --steps=pv を先に動かしてください（人気がすべて 0 になります）"), {});
const PV_MAX = Math.max(1, ...Object.values(pageviews).map((x) => x.views));
let noPageviews = 0;
export const popularityOf = (views: number, max: number) => Math.round((100 * Math.log1p(Math.max(0, views))) / Math.log1p(max));

/** 仕入れたものから、入れるスポットを決める（倉庫には触らない） */
function buildPlaces(b: Bundle, seen: Set<string>) {
  const out: PlaceRow[] = [];
  let skipped = 0;
  const allQids = new Set(b.osm.map((el) => el.tags.wikidata).filter(Boolean) as string[]);
  for (const el of b.osm) {
    const qid = el.tags.wikidata;
    const e = qid ? b.entities[qid] : undefined;
    const lat = el.lat ?? el.center?.lat; const lon = el.lon ?? el.center?.lon;
    if (!e || seen.has(qid) || lat == null || lon == null) continue;
    seen.add(qid);
    const jaTitle = e.sitelinks?.jawiki?.title;
    // 「清凉院 (京都市伏見区)」のような、同じ名前を区別するための後ろのかっこは外す
    const nameJa = (e.labels?.ja?.value ?? el.tags.name)?.replace(/\s+\([^()]+\)$/, "");
    // 日本語版 Wikipedia の記事がないものは、出典が弱いので入れない
    if (!jaTitle || !nameJa) { skipped++; continue; }
    const enTitle = e.sitelinks?.enwiki?.title;
    // 場所でないもの（人物、世界遺産のまとまりなど）は入れない。
    // OSM ではお墓や碑に「その人物」の Wikidata ID が付いていることがあり、そのまま使うと「崇徳天皇は神社です」のような間違いになる
    const types = best(e.claims?.P31).map((c) => (c.mainsnak.datavalue?.value as { id?: string })?.id).filter(Boolean) as string[];
    if (!e.claims?.P625?.length || types.some((t) => NOT_A_PLACE.has(t))) { skipped++; continue; }
    // 船：OpenStreetMap で船そのもの（展示の船・見える沈没船）のときだけ入れる。
    // - 海の底の沈没船（引き潮でも見えない）は、歩いて行けない（QGIS の点検で見つかった：軽巡洋艦「長良」）
    // - 船の記念碑や砲身の展示に、船の Wikidata ID が付いていることがある。そのまま使うと、碑の前で「長門は戦艦です」と出てしまう
    if (types.some((t) => SHIP_TYPES.has(t))) {
      const isShipItself = el.tags.historic === "ship" || el.tags.historic === "wreck";
      const underwater = el.tags.historic === "wreck" && el.tags["wreck:visible_at_low_tide"] !== "yes";
      if (!isShipItself || underwater) { skipped++; continue; }
    }
    // 寺社の土地・文化財の印・橋だけで見つかったもの（追加の種類）のうち、ほかの名所の一部（本殿・唐門など）は入れない。
    // 本体の名所があれば十分で、「本殿」のような名前だけの名所が並ぶと分かりにくいため。
    // 寺社・史跡などの印があるもの（塔頭など）は、前から入れているので、この決まりは当てない
    // 「meguri:list」は、地図ファイルになく Wikidata の座標で足した名所（data/extra_places.json）
    const baseTagged = ["amenity", "historic", "tourism", "leisure", "meguri:list"].some((k) => k in el.tags);
    const partOf = (e.claims?.P361 ?? []).map((c) => (c.mainsnak.datavalue?.value as { id?: string })?.id);
    if (!baseTagged && partOf.some((p) => p && p !== qid && allQids.has(p))) { skipped++; continue; }
    // 公園の印だけのものは、Wikidata に文化財の指定（名勝・史跡など）があるときだけ入れる（兼六園は入り、普通の公園は入らない）
    const otherTagged = baseTagged || el.tags.landuse === "religious" || "heritage" in el.tags || el.tags.man_made === "bridge";
    if (!otherTagged && el.tags.leisure === "park" && !best(e.claims?.P1435).length) { skipped++; continue; }

    const facts: PlaceRow["facts"] = [];
    for (const [pid, prop] of Object.entries(PROPS)) {
      // 終わった記録（終了時期のあるもの・旧国宝）は使わない。enrich.ts が Wikidata に聞いた結果
      const endedHere = new Set((ended[qid]?.ended ?? []).filter(([p]) => p === pid).map(([, v]) => (pid === "P571" ? yearOf({ time: `+${v}`, precision: 9 }) : v)));
      for (const c of best(e.claims?.[pid])) {
        if (c.mainsnak.snaktype !== "value") continue; // 「不明」「なし」は使わない
        const v = c.mainsnak.datavalue?.value;
        const hasRef = (c.references?.length ?? 0) > 0;
        if (pid === "P571") {
          const y = yearOf(v);
          if (y && !endedHere.has(y) && !facts.some((f) => f.prop === prop && f.value === y)) facts.push({ prop, value: y, label_ja: `${y}年`, label_en: y, has_reference: hasRef });
        } else {
          const id = (v as { id?: string })?.id;
          if (!id || endedHere.has(id) || facts.some((f) => f.prop === prop && f.value === id)) continue;
          const l = b.labels[id] ?? {};
          // 日本語の名前がない項目は、ただの ID になってしまうので使わない
          if (!l.ja) continue;
          // 英語名は、英語版 Wikipedia に記事があり、日本語の文字が混ざっていないときだけ使う
          const en = l.en && l.enwiki && !/[\u3040-\u30ff\u3400-\u9fff]/.test(l.en) ? l.en : null;
          facts.push({ prop, value: id, label_ja: l.ja, label_en: en, has_reference: hasRef });
        }
      }
    }
    // OSM の点に、別のものの Wikidata ID が付いていることがある（例：「天橋立神社」の点に「天橋立（砂州）」の ID）。
    // そのまま OSM の印（religion=shinto など）を使うと「天橋立は神社です」のような間違いになるので、
    // OSM の名前と Wikidata の名前が違うときは、OSM の印を使わず Wikidata の分類だけで種類を決める
    const sameThing = sameName(el.tags.name, nameJa);
    const typeLabels = facts.filter((f) => f.prop === "type").map((f) => f.label_ja ?? "");
    const kind: Kind = detectKind(typeLabels, sameThing ? el.tags : {});
    if (sameThing) {
      const tg = el.tags;
      const site = tg.website ?? tg["contact:website"];
      osmInfo.set(qid, {
        hours: tg.opening_hours?.slice(0, 120), fee: tg.fee === "yes" || tg.fee === "no" ? tg.fee : undefined,
        checked: (tg["check_date:opening_hours"] ?? tg.check_date)?.slice(0, 10),
        website: site && /^https?:\/\//.test(site) ? site : undefined,
      });
    }
    // 閉館した博物館・今は無い建物・ふだんの仕事の建物（放送局・今の学校など）は、訪ねる名所として出さない
    if (notAVisitPlace(typeLabels, kind, facts.some((f) => f.prop === "heritage"))) { skipped++; continue; }
    const sources = [
      { kind: "wikidata", url: `https://www.wikidata.org/wiki/${qid}`, revision: e.lastrevid, license: "CC0" },
      { kind: "wikipedia_ja", url: wikiUrl("ja", jaTitle), revision: b.revisions[`ja:${jaTitle}`] ?? null, license: "CC BY-SA 4.0" },
      ...(enTitle ? [{ kind: "wikipedia_en", url: wikiUrl("en", enTitle), revision: b.revisions[`en:${enTitle}`] ?? null, license: "CC BY-SA 4.0" }] : []),
    ];
    out.push({
      id: qid, name_ja: nameJa, name_en: e.labels?.en?.value ?? null, kind, popularity: pageviews[qid] ? popularityOf(pageviews[qid].views, PV_MAX) : (noPageviews++, 0),
      // 検索用の別名：Wikidata の別名と、日本語版 Wikipedia の記事名（名前と違うときだけ）
      aliases: [...new Set([...(b.aliases?.[qid] ?? []), jaTitle.replace(/\s+\([^()]+\)$/, "")])].filter((x) => x !== nameJa).join("|") || null,
      osm_ref: `${el.type}/${el.id}`, jawiki: wikiUrl("ja", jaTitle), enwiki: enTitle ? wikiUrl("en", enTitle) : null,
      lon, lat, facts, sources,
    });
  }
  return { places: out, skipped };
}

async function main() {
  const t0 = Date.now();
  const bundles = ACTIVE_AREAS.map((a) => {
    const file = join(CACHE, `bundle_${a}.json`);
    if (!existsSync(file)) throw new Error(`${file} がありません。先に npm run fetch -w ingest を流してください`);
    return { area: a, b: JSON.parse(readFileSync(file, "utf-8")) as Bundle };
  });
  const url = process.env.DATABASE_URL ?? "postgres://meguri:meguri_dev@localhost:5432/meguri";
  const db = new pg.Client({ connectionString: url, ssl: sslFor(url) });
  await db.connect();

  const seen = new Set<string>();
  const places: PlaceRow[] = [];
  let skipped = 0;
  const prefOf = new Map<string, { ja: string; en: string }>();
  for (const { area, b } of bundles) {
    const r = buildPlaces(b, seen);
    places.push(...r.places); skipped += r.skipped;
    const a = AREAS[area as keyof typeof AREAS];
    for (const p of r.places) prefOf.set(p.id, { ja: a.name_ja, en: a.name_en.replace(/ Prefecture$/, "") });
  }
  console.log(`入れるスポット ${places.length} 件（日本語の記事がない・場所でないので除いたもの ${skipped} 件）`);
  console.log(`人気：読まれた回数があるもの ${places.length - noPageviews} 件・ないもの ${noPageviews} 件（ないものは 0）`);

  await db.query("BEGIN");
  // 出典（まとめて）
  const srcRows = places.flatMap((p) => p.sources);
  const srcId = new Map<string, number>();
  for (const part of chunks(srcRows, 2000)) {
    const r = await db.query(
      `INSERT INTO sources (kind, url, revision, license)
       SELECT * FROM unnest($1::text[], $2::text[], $3::bigint[], $4::text[])
       ON CONFLICT (url) DO UPDATE SET revision = EXCLUDED.revision, retrieved_at = now() RETURNING id, url`,
      [part.map((s) => s.kind), part.map((s) => s.url), part.map((s) => s.revision), part.map((s) => s.license)],
    );
    for (const row of r.rows) srcId.set(row.url, row.id);
  }
  // スポット（まとめて）
  await db.query(`ALTER TABLE places ADD COLUMN IF NOT EXISTS pref_ja TEXT`);
  await db.query(`ALTER TABLE places ADD COLUMN IF NOT EXISTS pref_en TEXT`);
  for (const part of chunks(places, 1000)) {
    await db.query(
      `INSERT INTO places (id, name_ja, name_en, kind, popularity, osm_ref, jawiki, enwiki, geom, aliases, updated_at)
       SELECT id, name_ja, name_en, kind, popularity, osm_ref, jawiki, enwiki,
              ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography, aliases, now()
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[], $8::text[], $9::float8[], $10::float8[], $11::text[])
         AS t(id, name_ja, name_en, kind, popularity, osm_ref, jawiki, enwiki, lon, lat, aliases)
       ON CONFLICT (id) DO UPDATE SET name_ja=EXCLUDED.name_ja, name_en=EXCLUDED.name_en, kind=EXCLUDED.kind,
         popularity=EXCLUDED.popularity, osm_ref=EXCLUDED.osm_ref, jawiki=EXCLUDED.jawiki, enwiki=EXCLUDED.enwiki,
         geom=EXCLUDED.geom, aliases=EXCLUDED.aliases, status='active', updated_at=now()`,
      [part.map((p) => p.id), part.map((p) => p.name_ja), part.map((p) => p.name_en), part.map((p) => p.kind),
        part.map((p) => p.popularity), part.map((p) => p.osm_ref), part.map((p) => p.jawiki), part.map((p) => p.enwiki),
        part.map((p) => p.lon), part.map((p) => p.lat), part.map((p) => p.aliases)],
    );
    await db.query(
      `UPDATE places p SET pref_ja=t.ja, pref_en=t.en FROM unnest($1::text[], $2::text[], $3::text[]) AS t(id, ja, en) WHERE p.id=t.id`,
      [part.map((p) => p.id), part.map((p) => prefOf.get(p.id)?.ja ?? null), part.map((p) => prefOf.get(p.id)?.en ?? null)],
    );
  }
  // 今回の仕入れに入っていないスポットは、地図から外す（スタンプの記録は残すので、消さずに status を変える）
  const ids = places.map((p) => p.id);
  const gone = await db.query(`UPDATE places SET status='gone' WHERE status='active' AND NOT (id = ANY($1)) RETURNING id`, [ids]);

  // 事実（Wikidata から来たものだけを入れ直す。報告で hidden になったものは残す。作品の舞台は下でまとめて入れ直す）
  await db.query(`DELETE FROM facts WHERE status = 'active' AND prop = ANY($1) AND place_id = ANY($2)`, [Object.values(PROPS), ids]);
  const factRows = places.flatMap((p) => p.facts.map((f) => ({ ...f, place_id: p.id, source_id: srcId.get(p.sources[0].url)! })));
  const stored = new Map<string, Fact[]>();
  let nFacts = 0;
  for (const part of chunks(factRows, 3000)) {
    const r = await db.query(
      `INSERT INTO facts (place_id, prop, value, label_ja, label_en, has_reference, source_id)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::bool[], $7::int[])
       ON CONFLICT (place_id, prop, value) DO NOTHING RETURNING id, place_id, prop, value, label_ja, label_en`,
      [part.map((f) => f.place_id), part.map((f) => f.prop), part.map((f) => f.value), part.map((f) => f.label_ja ?? null),
        part.map((f) => f.label_en ?? null), part.map((f) => f.has_reference), part.map((f) => f.source_id)],
    );
    for (const row of r.rows) {
      const list = stored.get(row.place_id) ?? [];
      list.push({ id: row.id, prop: row.prop, value: row.value, label_ja: row.label_ja, label_en: row.label_en });
      stored.set(row.place_id, list);
      nFacts++;
    }
  }

  // ① 土台の文（まとめて）
  const textRows: Array<{ place_id: string; lang: string; body: string; fact_ids: string }> = [];
  for (const p of places) {
    const fs = stored.get(p.id) ?? [];
    const typeFact = fs.find((f) => f.prop === "type");
    const t = templateText({ ja: p.name_ja, en: p.name_en }, p.kind, fs, typeFact);
    const fids = `{${t.factIds.join(",")}}`;
    textRows.push({ place_id: p.id, lang: "ja", body: t.ja, fact_ids: fids }, { place_id: p.id, lang: "en", body: t.en, fact_ids: fids });
  }
  for (const part of chunks(textRows, 2000)) {
    await db.query(
      `INSERT INTO texts (place_id, lang, layer, body, fact_ids)
       SELECT place_id, lang, 'template', body, fact_ids::int[] FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS t(place_id, lang, body, fact_ids)
       ON CONFLICT (place_id, lang, layer) DO UPDATE SET body=EXCLUDED.body, fact_ids=EXCLUDED.fact_ids, created_at=now()`,
      [part.map((x) => x.place_id), part.map((x) => x.lang), part.map((x) => x.body), part.map((x) => x.fact_ids)],
    );
  }

  // 作品の舞台：works.ts で「公式ページに両方の名前が近くに載っている」と確かめたものだけを入れる
  let nWorks = 0;
  await db.query(`DELETE FROM facts WHERE status = 'active' AND prop LIKE 'work_%'`);
  if (existsSync(VERIFIED_FILE)) {
    const data = JSON.parse(readFileSync(WORKS_FILE, "utf-8")) as WorksFile;
    const verified = JSON.parse(readFileSync(VERIFIED_FILE, "utf-8")) as Verified;
    const placeSet = new Set(ids);
    for (const l of verified.links.filter((x) => x.ok)) {
      const w = data.works[l.work];
      // works.json から消したもの・URL を変えたものは、確かめ直すまで入れない
      const still = data.links.some((x) => x.work === l.work && x.place === l.place && x.url === l.url);
      if (!w || !still || !placeSet.has(l.place)) continue;
      const sid = (await db.query(
        `INSERT INTO sources (kind, url, revision, license, retrieved_at) VALUES ($3,$1,NULL,$4,$2)
         ON CONFLICT (url) DO UPDATE SET retrieved_at = EXCLUDED.retrieved_at RETURNING id`,
        // Wikidata の撮影場所・舞台の記録から来たものは、出典の種類を wikidata にする
        [l.url, verified.checkedAt, ...(l.url.startsWith("https://www.wikidata.org/") ? ["wikidata", "CC0"] : ["official", "事実のみ（本文は保存しない）"])],
      )).rows[0].id as number;
      const r = await db.query(
        `INSERT INTO facts (place_id, prop, value, label_ja, label_en, has_reference, source_id)
         VALUES ($1,$2,$3,$4,$5,true,$6) ON CONFLICT (place_id, prop, value) DO NOTHING RETURNING id`,
        [l.place, `work_${w.type}`, l.work, w.ja, w.en ?? null, sid],
      );
      if (r.rows[0]) nWorks++;
    }
  }
  await db.query("COMMIT");
  const loadSec = Math.round((Date.now() - t0) / 1000);
  console.log(`倉庫に入れました：スポット ${places.length} 件、事実 ${nFacts} 件、作品の舞台 ${nWorks} 件、地図から外したもの ${gone.rowCount} 件（${loadSec} 秒）`);

  await exportFiles(db, bundles.map(({ area, b }) => ({ area, starts: b.starts })));
  const size = (await db.query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS s, pg_database_size(current_database()) AS b`)).rows[0];
  console.log(`倉庫の大きさ：${size.s}`);
  writeFileSync(join(CACHE, "load_stats.json"), JSON.stringify({ at: new Date().toISOString(), places: places.length, facts: nFacts, works: nWorks, skipped, loadSeconds: loadSec, totalSeconds: Math.round((Date.now() - t0) / 1000), dbBytes: Number(size.b), db: url.includes("supabase") ? "supabase" : "local" }, null, 2));
  await db.end();
}

/** 倉庫から、配るファイルを書き出す */
async function exportFiles(db: pg.Client, areaStarts: Array<{ area: string; starts: Bundle["starts"] }>) {
  const rows = (await db.query(`
    SELECT p.id, p.name_ja, p.name_en, p.kind, p.popularity, p.jawiki, p.enwiki,
           ST_X(p.geom::geometry) AS lon, ST_Y(p.geom::geometry) AS lat,
           (SELECT body FROM texts WHERE place_id=p.id AND lang='ja' AND status='active' ORDER BY layer='ai' DESC LIMIT 1) AS text_ja,
           (SELECT body FROM texts WHERE place_id=p.id AND lang='en' AND status='active' ORDER BY layer='ai' DESC LIMIT 1) AS text_en,
           (SELECT json_agg(json_build_object('prop',f.prop,'ja',f.label_ja,'en',f.label_en,'ref',f.has_reference,
                     'url', CASE WHEN s.kind='official' THEN s.url END,
                     'key', CASE WHEN f.prop LIKE 'work\\_%' THEN f.value END) ORDER BY f.prop)
              FROM facts f JOIN sources s ON s.id=f.source_id
              WHERE f.place_id=p.id AND f.status='active' AND f.prop <> 'type') AS facts
    FROM places p WHERE p.status = 'active' ORDER BY p.popularity DESC, p.id`)).rows;

  // テーマごとの数（画面は、数がそろっているテーマだけを出す）。ルートの API と同じ決め方で数える
  const fr = (await db.query(`SELECT place_id, prop, value, label_ja FROM facts WHERE status='active'
    AND prop IN ('founded','heritage','part_of','deity','type') OR (status='active' AND prop LIKE 'work\\_%')`)).rows;
  const fby = new Map<string, typeof fr>();
  for (const f of fr) { const l = fby.get(f.place_id) ?? []; l.push(f); fby.set(f.place_id, l); }
  const tagCount: Record<string, number> = {};
  // スタンプで「何城集めたか」を数える一覧（地図にある城の ID）
  const LIST_TAGS = ["meijo100", "meijo100_zoku"];
  const lists: Record<string, string[]> = {};
  const kindCount: Record<string, number> = {};
  const workCount = new Map<string, { key: string; type: string; ja: string; en: string | null; n: number }>();
  for (const r of rows) {
    kindCount[r.kind] = (kindCount[r.kind] ?? 0) + 1;
    const fs = fby.get(r.id) ?? [];
    const years = fs.filter((f) => f.prop === "founded");
    const works = fs.filter((f) => f.prop.startsWith("work_")).map((f) => ({ type: f.prop.slice(5), key: f.value }));
    const tags = tagsOf({
      founded: years.length === 1 ? Number(years[0].value) : null,
      heritage: fs.filter((f) => f.prop === "heritage").map((f) => f.value),
      partOf: fs.filter((f) => f.prop === "part_of").map((f) => f.label_ja ?? ""),
      deity: fs.filter((f) => f.prop === "deity").map((f) => f.label_ja ?? ""),
      works, kind: r.kind,
      types: fs.filter((f) => f.prop === "type").map((f) => f.label_ja ?? ""),
    });
    for (const t of tags) tagCount[t] = (tagCount[t] ?? 0) + 1;
    for (const k of LIST_TAGS) if (tags.includes(k)) (lists[k] ??= []).push(r.id);
    for (const f of fs.filter((x) => x.prop.startsWith("work_"))) {
      const w = workCount.get(f.value) ?? { key: f.value, type: f.prop.slice(5), ja: f.label_ja, en: null, n: 0 };
      w.n++; workCount.set(f.value, w);
    }
  }
  const worksFile = JSON.parse(readFileSync(WORKS_FILE, "utf-8")) as WorksFile;
  for (const w of workCount.values()) w.en = worksFile.works[w.key]?.en ?? null;

  // 写真・Wikipedia の冒頭の文・公式サイト・営業時間（enrich.ts と OSM から。ないものは入れない）
  const imgs: Record<string, ImgInfo> = existsSync(ENRICH_IMG) ? JSON.parse(readFileSync(ENRICH_IMG, "utf-8")) : {};
  const wps: Record<string, WpExtract> = existsSync(ENRICH_WP) ? JSON.parse(readFileSync(ENRICH_WP, "utf-8")) : {};
  const extrasOf = (id: string) => {
    const wd = ended[id]; const o = osmInfo.get(id); const im = wd?.image ? imgs[wd.image] : null; const wp = wps[id];
    return {
      ...(im ? { image: { ...im, thumb: im.thumb.replace(/\?.*$/, "") } } : {}),
      ...(wd?.website ?? o?.website ? { website: wd?.website ?? o?.website } : {}),
      ...(wp?.ja ? { wp_ja: wp.ja } : {}), ...(wp?.en ? { wp_en: wp.en } : {}),
      ...(o?.hours ? { hours: o.hours } : {}), ...(o?.fee ? { fee: o.fee } : {}), ...(o?.checked && (o.hours || o.fee) ? { checked: o.checked } : {}),
    };
  };

  // 区画ごとに分ける
  rmSync(join(OUT, "cells"), { recursive: true, force: true });
  mkdirSync(join(OUT, "cells"), { recursive: true });
  const cells = new Map<string, unknown[]>();
  const overview = new Map<string, TilePoint[]>();
  const tileSpots: TilePoint[] = [];
  for (const r of rows) {
    const feature = {
      type: "Feature", id: r.id,
      geometry: { type: "Point", coordinates: [Math.round(r.lon * 1e6) / 1e6, Math.round(r.lat * 1e6) / 1e6] },
      properties: {
        id: r.id, name_ja: r.name_ja, name_en: r.name_en, kind: r.kind, popularity: r.popularity,
        jawiki: r.jawiki, enwiki: r.enwiki, wikidata: `https://www.wikidata.org/wiki/${r.id}`,
        text_ja: r.text_ja, text_en: r.text_en, facts: r.facts ?? [],
        ...extrasOf(r.id),
      },
    };
    const k = cellKey(r.lat, r.lon);
    const list = cells.get(k) ?? []; list.push(feature); cells.set(k, list);
    const [plon, plat] = feature.geometry.coordinates;
    tileSpots.push({ lon: plon, lat: plat, props: { id: r.id, name_ja: r.name_ja, name_en: r.name_en, kind: r.kind, popularity: r.popularity, cell: k } });
    // 引いて見たとき用：人気順に並んでいるので、各四角の先頭から数件だけ（軽い形で）
    const ok = `${Math.floor(r.lat / OVERVIEW_CELL)}_${Math.floor(r.lon / OVERVIEW_CELL)}`;
    const ol = overview.get(ok) ?? [];
    if (ol.length < OVERVIEW_PER_CELL) {
      // 名前は引いた状態では出さないので入れない。区画は、押したときに解説のファイルを開くのに使う
      // （タイルの座標は少し丸められるので、区画の境目でずれないように、区画のキーを持たせる）
      ol.push({ lon: plon, lat: plat, props: { id: r.id, kind: r.kind, popularity: r.popularity, cell: k } });
      overview.set(ok, ol);
    }
  }
  let cellBytes = 0, maxCell = 0;
  for (const [k, fs] of cells) {
    const s = JSON.stringify({ type: "FeatureCollection", features: fs });
    writeFileSync(join(OUT, "cells", `${k}.json`), s);
    cellBytes += Buffer.byteLength(s); maxCell = Math.max(maxCell, Buffer.byteLength(s));
  }
  // 地図に出す点は PMTiles に（引いたとき用の層と、寄ったとき用の層）
  const overviewPts = [...overview.values()].flat();
  const pmBytes = writePmtiles(overviewPts, tileSpots, join(OUT, "spots.pmtiles"), join(CACHE, "pmtiles"));
  // 前の形の全体図は、もう使わない
  rmSync(join(OUT, "overview.json"), { force: true });

  const starts = areaStarts.flatMap(({ area, starts: found }) => AREAS[area as keyof typeof AREAS].starts.map((s) => {
    const p = found?.[s.wikidata];
    if (!p) throw new Error(`出発地点「${s.ja}」の位置がありません。npm run fetch -w ingest を流し直してください`);
    return { key: s.key, ja: s.ja, en: s.en, group_ja: s.group_ja, group_en: s.group_en, lat: p.lat, lon: p.lon };
  }));
  const meta = {
    version: new Date().toISOString().replace(/\D/g, "").slice(0, 14),
    cell: CELL,
    areas: ACTIVE_AREAS.map((a) => ({ id: a, ja: AREAS[a].name_ja, en: AREAS[a].name_en, box: AREAS[a].box })),
    starts,
    total: rows.length,
    kinds: kindCount,
    tags: Object.fromEntries(Object.keys(TAG_THEMES).map((k) => [k, tagCount[k] ?? 0])),
    works: [...workCount.values()].sort((a, b) => b.n - a.n),
    lists,
    cells: Object.fromEntries([...cells].map(([k, fs]) => [k, fs.length])),
  };
  writeFileSync(join(OUT, "meta.json"), JSON.stringify(meta));
  // 古い形のファイル（全部を1つにまとめたもの）は、もう使わない
  rmSync(join(OUT, "spots.geojson"), { force: true });
  // 作品の舞台の確かめ（works.ts）で使う、ID と名前の一覧
  writeFileSync(PLACES_INDEX, JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, r.name_ja]))));
  // enrich.ts が Wikipedia の冒頭の文を取るための、記事名の一覧
  const title = (u: string | null) => (u ? decodeURIComponent(u.split("/wiki/")[1] ?? "").replace(/_/g, " ") : undefined);
  writeFileSync(join(CACHE, "places_titles.json"), JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, { ja: title(r.jawiki), en: title(r.enwiki) }]))));
  const kb = (n: number) => `${Math.round(n / 1024)}KB`;
  console.log(`配るファイルを書き出しました：${rows.length} 件、区画 ${cells.size} 個（合計 ${kb(cellBytes)}、いちばん大きい区画 ${kb(maxCell)}）、地図の点 spots.pmtiles ${kb(pmBytes)}（全体用 ${overviewPts.length} 件・全部 ${tileSpots.length} 件）`);
  writeFileSync(join(CACHE, "export_stats.json"), JSON.stringify({ places: rows.length, cells: cells.size, cellBytes, maxCellBytes: maxCell, pmtilesBytes: pmBytes, overviewFeatures: overviewPts.length, tags: meta.tags, kinds: kindCount, works: meta.works }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
