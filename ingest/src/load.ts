/**
 * 倉庫に入れる（夜の処理の 2〜3、5 にあたる部分）
 *
 *  1. 仕入れたもの（ingest/cache/bundle_*.json）から、スポット・出典・事実を作り、PostGIS に入れる
 *  2. 事実から ① 土台の文（日英）を作って、倉庫に入れる
 *  3. 倉庫から、配るファイル（web/public/data/spots.geojson）を書き出す
 *     → 本番では、これを S3 に置いて CloudFront で配る（今は Vite がそのまま配る）
 */
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { VERIFIED_FILE, WORKS_FILE, type Verified, type WorksFile } from "./works.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { sslFor } from "../../api/src/db.js";
import { DEFAULT_AREA } from "./area.js";
import { CACHE, PROPS } from "./fetch-shared.js";
import { detectKind, templateText, type Fact, type Kind } from "./templates.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "..", "web", "public", "data");

type Claim = { mainsnak: { snaktype: string; datavalue?: { value: unknown } }; references?: unknown[]; rank: string };
type Entity = {
  id: string; lastrevid: number;
  labels?: Record<string, { value: string }>;
  sitelinks?: Record<string, { title: string }>;
  claims?: Record<string, Claim[]>;
};
type Bundle = {
  osm: Array<{ type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags: Record<string, string> }>;
  entities: Record<string, Entity>;
  siteCounts: Record<string, number>;
  labels: Record<string, { ja?: string; en?: string; enwiki?: boolean }>;
  revisions: Record<string, number>;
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

const wikiUrl = (lang: string, title: string) => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

async function main() {
  const b = JSON.parse(readFileSync(join(CACHE, `bundle_${DEFAULT_AREA}.json`), "utf-8")) as Bundle;
  const url = process.env.DATABASE_URL ?? "postgres://meguri:meguri_dev@localhost:5432/meguri";
  const db = new pg.Client({ connectionString: url, ssl: sslFor(url) });
  await db.connect();

  const seen = new Set<string>();
  let nPlaces = 0, nFacts = 0, skipped = 0;
  await db.query("BEGIN");
  for (const el of b.osm) {
    const qid = el.tags.wikidata;
    const e = qid ? b.entities[qid] : undefined;
    const lat = el.lat ?? el.center?.lat; const lon = el.lon ?? el.center?.lon;
    if (!e || seen.has(qid) || lat == null || lon == null) continue;
    seen.add(qid);
    const jaTitle = e.sitelinks?.jawiki?.title;
    const nameJa = e.labels?.ja?.value ?? el.tags.name;
    // 日本語版 Wikipedia の記事がないものは、出典が弱いので入れない
    if (!jaTitle || !nameJa) { skipped++; continue; }
    const enTitle = e.sitelinks?.enwiki?.title;
    // 場所でないもの（人物、世界遺産のまとまりなど）は入れない。
    // OSM ではお墓や碑に「その人物」の Wikidata ID が付いていることがあり、そのまま使うと「崇徳天皇は神社です」のような間違いになる
    const types = (e.claims?.P31 ?? []).map((c) => (c.mainsnak.datavalue?.value as { id?: string })?.id).filter(Boolean) as string[];
    if (!e.claims?.P625?.length || types.some((t) => NOT_A_PLACE.has(t))) { skipped++; continue; }

    // 事実を集める
    const facts: Array<Omit<Fact, "id"> & { has_reference: boolean }> = [];
    for (const [pid, prop] of Object.entries(PROPS)) {
      for (const c of e.claims?.[pid] ?? []) {
        if (c.rank === "deprecated" || c.mainsnak.snaktype !== "value") continue; // 「不明」「なし」は使わない
        const v = c.mainsnak.datavalue?.value;
        const hasRef = (c.references?.length ?? 0) > 0;
        if (pid === "P571") {
          const y = yearOf(v);
          if (y) facts.push({ prop, value: y, label_ja: `${y}年`, label_en: y, has_reference: hasRef });
        } else {
          const id = (v as { id?: string })?.id;
          if (!id) continue;
          const l = b.labels[id] ?? {};
          // 日本語の名前がない項目は、ただの ID になってしまうので使わない
          if (!l.ja) continue;
          // 英語名は、英語版 Wikipedia に記事があり、日本語の文字が混ざっていないときだけ使う
          const en = l.en && l.enwiki && !/[\u3040-\u30ff\u3400-\u9fff]/.test(l.en) ? l.en : null;
          facts.push({ prop, value: id, label_ja: l.ja, label_en: en, has_reference: hasRef });
        }
      }
    }
    const kind: Kind = detectKind(facts.filter((f) => f.prop === "type").map((f) => f.label_ja ?? ""), el.tags);

    // 出典
    const src = async (kind: string, url: string, revision: number | null, license: string) =>
      (await db.query(
        `INSERT INTO sources (kind, url, revision, license) VALUES ($1,$2,$3,$4)
         ON CONFLICT (url) DO UPDATE SET revision = EXCLUDED.revision, retrieved_at = now() RETURNING id`,
        [kind, url, revision, license],
      )).rows[0].id as number;
    const wdSource = await src("wikidata", `https://www.wikidata.org/wiki/${qid}`, e.lastrevid, "CC0");
    await src("wikipedia_ja", wikiUrl("ja", jaTitle), b.revisions[`ja:${jaTitle}`] ?? null, "CC BY-SA 4.0");
    if (enTitle) await src("wikipedia_en", wikiUrl("en", enTitle), b.revisions[`en:${enTitle}`] ?? null, "CC BY-SA 4.0");

    // スポット
    await db.query(
      `INSERT INTO places (id, name_ja, name_en, kind, popularity, osm_ref, jawiki, enwiki, geom, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, ST_SetSRID(ST_MakePoint($9,$10),4326)::geography, now())
       ON CONFLICT (id) DO UPDATE SET name_ja=EXCLUDED.name_ja, name_en=EXCLUDED.name_en, kind=EXCLUDED.kind,
         popularity=EXCLUDED.popularity, osm_ref=EXCLUDED.osm_ref, jawiki=EXCLUDED.jawiki, enwiki=EXCLUDED.enwiki,
         geom=EXCLUDED.geom, updated_at=now()`,
      [qid, nameJa, e.labels?.en?.value ?? null, kind, b.siteCounts[qid] ?? 0, `${el.type}/${el.id}`,
        wikiUrl("ja", jaTitle), enTitle ? wikiUrl("en", enTitle) : null, lon, lat],
    );
    nPlaces++;

    // 事実（入れ直す。報告で hidden になったものは残す）
    // Wikidata から来た事実だけを入れ直す（作品の舞台は、下でまとめて入れ直す）
    await db.query(`DELETE FROM facts WHERE place_id = $1 AND status = 'active' AND prop = ANY($2)`, [qid, Object.values(PROPS)]);
    const stored: Fact[] = [];
    for (const f of facts) {
      const r = await db.query(
        `INSERT INTO facts (place_id, prop, value, label_ja, label_en, has_reference, source_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (place_id, prop, value) DO NOTHING RETURNING id, status`,
        [qid, f.prop, f.value, f.label_ja, f.label_en, f.has_reference, wdSource],
      );
      if (r.rows[0]) { stored.push({ id: r.rows[0].id, ...f }); nFacts++; }
    }

    // ① 土台の文
    const typeFact = stored.find((f) => f.prop === "type");
    const t = templateText({ ja: nameJa, en: e.labels?.en?.value }, kind, stored, typeFact);
    for (const [lang, body] of [["ja", t.ja], ["en", t.en]] as const) {
      await db.query(
        `INSERT INTO texts (place_id, lang, layer, body, fact_ids) VALUES ($1,$2,'template',$3,$4)
         ON CONFLICT (place_id, lang, layer) DO UPDATE SET body=EXCLUDED.body, fact_ids=EXCLUDED.fact_ids, created_at=now()`,
        [qid, lang, body, t.factIds],
      );
    }
  }
  // 作品の舞台：works.ts で「公式ページに両方の名前が近くに載っている」と確かめたものだけを入れる
  let nWorks = 0;
  await db.query(`DELETE FROM facts WHERE status = 'active' AND prop LIKE 'work_%'`);
  if (existsSync(VERIFIED_FILE)) {
    const data = JSON.parse(readFileSync(WORKS_FILE, "utf-8")) as WorksFile;
    const verified = JSON.parse(readFileSync(VERIFIED_FILE, "utf-8")) as Verified;
    for (const l of verified.links.filter((x) => x.ok)) {
      const w = data.works[l.work];
      if (!w || !seen.has(l.place)) continue;
      const sid = (await db.query(
        `INSERT INTO sources (kind, url, revision, license, retrieved_at) VALUES ('official',$1,NULL,'事実のみ（本文は保存しない）',$2)
         ON CONFLICT (url) DO UPDATE SET retrieved_at = EXCLUDED.retrieved_at RETURNING id`,
        [l.url, verified.checkedAt],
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
  console.log(`倉庫に入れました：スポット ${nPlaces} 件、事実 ${nFacts} 件、作品の舞台 ${nWorks} 件（日本語の記事がない・場所でないので除いたもの ${skipped} 件）`);

  // 配るファイルを書き出す（倉庫から作る）
  const rows = (await db.query(`
    SELECT p.id, p.name_ja, p.name_en, p.kind, p.popularity, p.jawiki, p.enwiki,
           ST_X(p.geom::geometry) AS lon, ST_Y(p.geom::geometry) AS lat,
           (SELECT body FROM texts WHERE place_id=p.id AND lang='ja' AND status='active' ORDER BY layer='ai' DESC LIMIT 1) AS text_ja,
           (SELECT body FROM texts WHERE place_id=p.id AND lang='en' AND status='active' ORDER BY layer='ai' DESC LIMIT 1) AS text_en,
           (SELECT json_agg(json_build_object('prop',f.prop,'ja',f.label_ja,'en',f.label_en,'ref',f.has_reference,
                     'url', CASE WHEN s.kind='official' THEN s.url END,
                     'key', CASE WHEN f.prop LIKE 'work\_%' THEN f.value END) ORDER BY f.prop)
              FROM facts f JOIN sources s ON s.id=f.source_id
              WHERE f.place_id=p.id AND f.status='active' AND f.prop <> 'type') AS facts
    FROM places p WHERE p.status = 'active' ORDER BY p.popularity DESC`)).rows;
  mkdirSync(OUT, { recursive: true });
  const geojson = {
    type: "FeatureCollection",
    features: rows.map((r) => ({
      type: "Feature",
      id: r.id,
      geometry: { type: "Point", coordinates: [r.lon, r.lat] },
      properties: {
        id: r.id, name_ja: r.name_ja, name_en: r.name_en, kind: r.kind, popularity: r.popularity,
        jawiki: r.jawiki, enwiki: r.enwiki, wikidata: `https://www.wikidata.org/wiki/${r.id}`,
        text_ja: r.text_ja, text_en: r.text_en, facts: r.facts ?? [],
      },
    })),
  };
  writeFileSync(join(OUT, "spots.geojson"), JSON.stringify(geojson));
  console.log(`配るファイルを書き出しました：web/public/data/spots.geojson（${rows.length} 件）`);
  await db.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
