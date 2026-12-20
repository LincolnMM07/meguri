/**
 * Meguri の API（Hono）。
 * 今は Node で動かす（server.ts）。AWS に出すときは、同じ app を Lambda で包む（lambda.ts）。
 *
 * 見るだけのもの（地図・スポット・解説）は API を通さず、置いてあるファイル（data/ の区画ごとの JSON）を配る。
 * ここにあるのは、その場で計算が必要なものだけ：検索、ルート3案、チェックイン、報告。
 */
import { Hono } from "hono";
import { cors } from "hono/cors";
import type pg from "pg";
import { coveredNames } from "../../ingest/src/area.js";
import worksJson from "../../ingest/data/works.json" with { type: "json" };
import seichiWorksJson from "../../ingest/data/seichi_works.json" with { type: "json" };
import { USER_SPOT, REPORT_REASONS, cleanName, hideByVotes } from "./userspots.js";
import { shapeGeo, type GeoRow } from "./geocode.js";
import { haversineM, WORK_TYPES, isTagTheme, isWorkTag, nearbyList, parseTheme, planRoutes, tagsOf, TAG_THEMES, type Candidate, type Kind, type Pace } from "./route.js";
import { tableWalk, walkPairsFrom, type WalkPairs } from "./walk-table.js";
import { createLimiter } from "./rate-limit.js";

export type Config = {
  checkinRadiusM: number;
  /** 候補の id どうしの道のり（walk_pairs）を読む。テストでは表を使わない値に差し替える */
  loadWalkPairs?: (ids: string[]) => Promise<WalkPairs>;
};

/** 作品名を比べやすくする（全角半角・大文字小文字・空白・記号の違いをなくす） */
const normWork = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s・!！?？。、「」『』〈〉()（）~〜\-－\ufeff]/g, "");
/** 聖地を登録するときに選べる作品 */
const SEICHI_WORKS = (() => {
  const list = (seichiWorksJson as { works: Array<{ k: string; ja: string; y: string; a?: string[] }> }).works;
  return { list, byKey: new Map(list.map((w) => [w.k, w])) };
})();
/** 作品の別名（works.json の aliases） */
const WORK_ALIASES: Record<string, string[]> = Object.fromEntries(
  Object.entries((worksJson as { works: Record<string, { aliases?: string[] }> }).works).map(([k, w]) => [k, w.aliases ?? []]),
);
/** 作品名から作るルートで、その作品の場所に付ける印（ふつうのテーマとは別） */
const WORK_SEARCH_TAG = "work:search";
/** 住所検索の結果を覚えておく（同じ言葉で何度も聞かない）と、最後に聞いた時刻 */
const geoCache = new Map<string, Array<{ name: string; detail: string; lat: number; lon: number; icon: string }>>();
let geoLast = 0;
/** 歩く道順（OSRM の歩行者用）。同じ道順は覚えておいて、もう一度は聞かない */
const walkCache = new Map<string, { path: [number, number][]; legs: number[] }>();
let walkLast = 0;
/** ルートの候補として倉庫から取る列（候補の取り方と、近くの候補を探すときで同じ） */
const CAND_COLS = `p.id, p.name_ja, p.name_en, p.kind, p.popularity,
              ST_Y(p.geom::geometry) AS lat, ST_X(p.geom::geometry) AS lon,
              (SELECT min(value::int) FROM facts f WHERE f.place_id=p.id AND f.prop='founded' AND f.status='active') AS founded,
              EXISTS (SELECT 1 FROM facts f WHERE f.place_id=p.id AND f.prop='heritage' AND f.status='active') AS heritage,
              (SELECT count(*) FROM facts f WHERE f.place_id=p.id AND f.prop='founded' AND f.status='active') AS founded_n,
              ARRAY(SELECT value FROM facts f WHERE f.place_id=p.id AND f.prop='heritage' AND f.status='active') AS heritage_q,
              ARRAY(SELECT coalesce(label_ja,'') FROM facts f WHERE f.place_id=p.id AND f.prop='part_of' AND f.status='active') AS part_of,
              ARRAY(SELECT coalesce(label_ja,'') FROM facts f WHERE f.place_id=p.id AND f.prop='deity' AND f.status='active') AS deity,
              ARRAY(SELECT coalesce(label_ja,'') FROM facts f WHERE f.place_id=p.id AND f.prop='type' AND f.status='active') AS types,
              ARRAY(SELECT substr(prop,6) || ':' || value FROM facts f WHERE f.place_id=p.id AND f.prop LIKE 'work\\_%' AND f.status='active') AS works`;
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const isLat = (v: number) => Number.isFinite(v) && v >= -90 && v <= 90;
const isLon = (v: number) => Number.isFinite(v) && v >= -180 && v <= 180;
const PACES: Pace[] = ["slow", "normal", "fast"];

export function createApp(db: pg.Pool, config: Config) {
  const app = new Hono().basePath("/api");
  app.use("*", cors());

  // 投稿の回数の制限：同じ人（IP）から、1分に30回を超える投稿は受け付けない（無料で行う。rate-limit.ts）
  const postLimit = createLimiter({ limit: 30, windowMs: 60_000 });
  app.use("*", async (c, next) => {
    if (c.req.method === "POST") {
      // CloudFront が付ける、見ている人の住所（ポート番号は外す）。無いときは、まとめて1つの人として数える
      const ip = (c.req.header("cloudfront-viewer-address") ?? "unknown").replace(/:\d+$/, "");
      if (!postLimit.allow(ip)) return c.json({ error: "少し待ってから、もう一度お試しください" }, 429);
    }
    await next();
  });

  /** 候補の id だけに絞って walk_pairs を読む（表の全部は読まない）。読めなかったときは空にして、直線の目安で出す */
  const loadWalkPairs = config.loadWalkPairs ?? (async (ids: string[]): Promise<WalkPairs> => {
    if (ids.length === 0) return new Map();
    const { rows } = await db.query(
      `SELECT from_id, to_id, m FROM walk_pairs WHERE from_id = ANY($1::text[]) AND to_id = ANY($1::text[])`,
      [ids],
    );
    return walkPairsFrom(rows.map((r) => ({ from: r.from_id, to: r.to_id, m: Number(r.m) })));
  });

  app.get("/health", (c) => c.json({ ok: true }));

  /** 検索：名前（日英）か、近く（現在地から半径○m）。両方指定したら、名前で絞って近い順 */
  // 住所・ホテル名などから出発地点を探す（OpenStreetMap の Nominatim）。
  // Nominatim の決まり：1秒に1回まで、入力中の候補表示には使わない、結果は使い回す、出典を出す。
  // そのため「探す」を押したときだけ、このサーバーから聞く。同じ言葉は覚えておいて、もう一度は聞かない
  app.get("/geocode", async (c) => {
    const q = String(c.req.query("q") ?? "").trim().slice(0, 80);
    if (q.length < 2) return c.json({ results: [] });
    const hit = geoCache.get(q);
    if (hit) return c.json({ results: hit });
    const ask = async (text: string) => {
      const wait = geoLast + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      geoLast = Date.now();
      const r = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q: text, format: "jsonv2", countrycodes: "jp", limit: "5", "accept-language": "ja" }), {
        headers: { "User-Agent": "Meguri/0.3 (https://d3q2pdl2rn8h1g.cloudfront.net; walking-route portfolio app)" }, signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error("busy");
      return (await r.json()) as GeoRow[];
    };
    try {
      let rows = await ask(q);
      // 番地まで書いた住所は見つからないことが多いので、番地を外して町の名前でもう一度だけ探す
      const town = q.normalize("NFKC").replace(/[0-9０-９-－ー丁目番地号の\s]+$/u, "").replace(/\d.*$/, "").trim();
      if (!rows.length && town.length >= 2 && town !== q) rows = await ask(town);
      // 種類と住所を付け、同じ表示のものは1つにまとめる（geocode.ts）
      const results = shapeGeo(rows);
      if (geoCache.size > 500) geoCache.clear();
      geoCache.set(q, results);
      return c.json({ results });
    } catch { return c.json({ results: [], error: "busy" }); }
  });

  // 道に沿った歩く道順（FOSSGIS の OSRM。OpenStreetMap の道を使う）。
  // 決まり：1秒に1回まで・たくさん使わない・出典を出す。そのため、画面で見ているルート1本につき1回だけ、
  // 立ち寄り先をまとめて聞く。同じ道順は覚えておく。取れなかったときは、画面は直線の目安のまま
  app.get("/walk", async (c) => {
    const raw = String(c.req.query("pts") ?? "");
    const pts = raw.split(";").map((p) => p.split(",").map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite)
      && p[0] > 122 && p[0] < 154 && p[1] > 20 && p[1] < 46);
    if (pts.length < 2 || pts.length > 16 || pts.length !== raw.split(";").length) return c.json({ error: "bad" }, 400);
    const key = pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";");
    const hit = walkCache.get(key);
    if (hit) return c.json(hit);
    try {
      const wait = walkLast + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      walkLast = Date.now();
      const r = await fetch(`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${key}?overview=full&geometries=geojson&steps=false`, {
        headers: { "User-Agent": "Meguri/0.3 (https://d3q2pdl2rn8h1g.cloudfront.net; walking-route portfolio app)" }, signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) throw new Error("busy");
      const j = (await r.json()) as { code: string; routes?: Array<{ geometry: { coordinates: [number, number][] }; legs: Array<{ distance: number }> }> };
      const rt = j.code === "Ok" ? j.routes?.[0] : undefined;
      if (!rt) throw new Error("none");
      const out = { path: rt.geometry.coordinates.map((p) => [Number(p[0].toFixed(5)), Number(p[1].toFixed(5))] as [number, number]), legs: rt.legs.map((l) => Math.round(l.distance)) };
      if (walkCache.size > 300) walkCache.clear();
      walkCache.set(key, out);
      return c.json(out);
    } catch { return c.json({ error: "busy" }); }
  });

  // テーマ（または作品名）に合う場所を、全国から人気の順に 20か所（旅の前に、行き先を選ぶため）
  /**
   * ルートの近くの駅・バス停（ルートの名所のどれかから 1.5km 以内）。名所にいちばん近い順に、駅 3か所・バス停 5か所まで。
   * 作品の舞台から始めたルートで、「近くの駅・バス停から歩く」を選べるようにするため
   */
  app.get("/stops-near", async (c) => {
    const raw = String(c.req.query("pts") ?? "");
    const pts = raw.split(";").map((p) => p.split(",").map(Number)).filter((p) => p.length === 2 && isLat(p[0]) && isLon(p[1]));
    if (pts.length < 1 || pts.length > 16 || pts.length !== raw.split(";").length) return c.json({ error: "bad" }, 400);
    const { rows } = await db.query(
      `WITH r AS (SELECT ST_Collect(ST_SetSRID(ST_MakePoint(lon, lat), 4326))::geography AS g
                  FROM unnest($1::float8[], $2::float8[]) AS t(lat, lon)),
            near AS (
              SELECT s.kind, s.name, s.name_en, ST_Y(s.geom::geometry) AS lat, ST_X(s.geom::geometry) AS lon,
                     round(ST_Distance(s.geom, r.g))::int AS m,
                     row_number() OVER (PARTITION BY s.kind ORDER BY ST_Distance(s.geom, r.g)) AS n
              FROM stops s, r WHERE ST_DWithin(s.geom, r.g, 1500))
       SELECT kind, name, name_en, lat, lon, m FROM near
       WHERE (kind = 'station' AND n <= 3) OR (kind = 'bus' AND n <= 5) ORDER BY kind DESC, m`,
      [pts.map((p) => p[0]), pts.map((p) => p[1])],
    );
    return c.json({ stops: rows });
  });

  /**
   * ルートの近くのカフェ・レストラン（ルートの名所のどれかから 300m 以内。名所に近い順に 20 件まで）。
   * 名所と同じように、ルートへ追加できるようにするため。お店の評価や営業時間は持っていない
   */
  app.get("/food-near", async (c) => {
    const raw = String(c.req.query("pts") ?? "");
    const pts = raw.split(";").map((p) => p.split(",").map(Number)).filter((p) => p.length === 2 && isLat(p[0]) && isLon(p[1]));
    if (pts.length < 1 || pts.length > 16 || pts.length !== raw.split(";").length) return c.json({ error: "bad" }, 400);
    const { rows } = await db.query(
      `WITH r AS (SELECT ST_Collect(ST_SetSRID(ST_MakePoint(lon, lat), 4326))::geography AS g
                  FROM unnest($1::float8[], $2::float8[]) AS t(lat, lon))
       SELECT 'food:' || f.id AS id, f.kind, f.name, f.name_en, f.cuisine,
              ST_Y(f.geom::geometry) AS lat, ST_X(f.geom::geometry) AS lon, round(ST_Distance(f.geom, r.g))::int AS m
       FROM food f, r WHERE ST_DWithin(f.geom, r.g, 300) ORDER BY m LIMIT 20`,
      [pts.map((p) => p[0]), pts.map((p) => p[1])],
    );
    return c.json({ food: rows });
  });

  app.get("/theme-top", async (c) => {
    const themeText = String(c.req.query("theme") ?? "").slice(0, 100);
    const rawTag = themeText.startsWith("tag:") ? themeText.slice(4) : "";
    const tag = isTagTheme(rawTag) || isWorkTag(rawTag) ? rawTag : null;
    const kinds = tag ? null : parseTheme(themeText).kinds;
    const rows = (await db.query(
      `SELECT ${CAND_COLS} FROM places p WHERE p.status='active' AND p.kind <> 'roadside' ORDER BY p.popularity DESC LIMIT 4000`,
    )).rows;
    const results = rows.filter((r) => {
      const tags = tagsOf({
        founded: Number(r.founded_n) === 1 ? r.founded : null, heritage: r.heritage_q, partOf: r.part_of, deity: r.deity, kind: r.kind, types: r.types,
        works: (r.works as string[]).map((x) => { const [type, key] = x.split(":"); return { type, key }; }),
      });
      return tag ? tags.includes(tag) : kinds ? kinds.includes(r.kind) : true;
    }).slice(0, 20).map((r) => ({ id: r.id, name_ja: r.name_ja, name_en: r.name_en, kind: r.kind, lat: r.lat, lon: r.lon }));
    return c.json({ results });
  });

  app.get("/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 50);
    const lat = num(c.req.query("lat")), lon = num(c.req.query("lon"));
    const radius = Math.min(num(c.req.query("radius")) || 800, 5000);
    const hasPoint = isLat(lat) && isLon(lon);
    if (!q && !hasPoint) return c.json({ error: "q か lat/lon を指定してください" }, 400);
    const params: unknown[] = [];
    const where: string[] = ["status = 'active'"];
    // 別名（aliases）でも探す。例：「大阪城」→ 大坂城
    if (q) { params.push(`%${q}%`); where.push(`(name_ja ILIKE $${params.length} OR name_en ILIKE $${params.length} OR aliases ILIKE $${params.length})`); }
    let dist = "NULL::float";
    if (hasPoint) {
      params.push(lon, lat);
      const pt = `ST_SetSRID(ST_MakePoint($${params.length - 1}, $${params.length}), 4326)::geography`;
      dist = `ST_Distance(geom, ${pt})`;
      if (!q) { params.push(radius); where.push(`ST_DWithin(geom, ${pt}, $${params.length})`); }
    }
    const { rows } = await db.query(
      `SELECT id, name_ja, name_en, kind, pref_ja, pref_en, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon,
              round(${dist})::int AS distance_m
       FROM places WHERE ${where.join(" AND ")}
       ORDER BY ${hasPoint ? "distance_m" : "popularity DESC"} LIMIT 30`,
      params,
    );
    return c.json({ results: rows });
  });

  /** ルート3案。AIは使わない（物語は型の文。AIの物語は後から差し替える） */
  app.post("/routes", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    let lat = num(body.lat), lon = num(body.lon);
    const minutes = Math.round(num(body.minutes));
    const pace: Pace = PACES.includes(body.pace) ? body.pace : "normal";
    if (!isLat(lat) || !isLon(lon)) return c.json({ error: "出発地点（lat/lon）が正しくありません" }, 400);
    if (!(minutes >= 30 && minutes <= 600)) return c.json({ error: "使える時間は30〜600分で指定してください" }, 400);
    const themeText = String(body.theme ?? "").slice(0, 100);
    // 「tag:era_heian」のような値は、事実から決まるテーマ。それ以外は言葉から種類を読む
    const rawTag = themeText.startsWith("tag:") ? themeText.slice(4) : "";
    const tag = isTagTheme(rawTag) || isWorkTag(rawTag) ? rawTag : null;
    const theme = tag ? { kinds: null, historyBoost: false, unsupported: null } : parseTheme(themeText);
    // 対応していないテーマには、関係のないルートを出さない（はっきり「まだない」と伝える）
    if (theme.unsupported) {
      return c.json({
        routes: [],
        notice: theme.unsupported === "anime"
          ? { ja: "アニメの聖地めぐりは、まだ準備中です。「テーマ」の一覧から選んでください。", en: "Anime locations are not available yet. Please choose from the theme list." }
          : { ja: "このテーマに合う名所は、まだありません。「テーマ」の一覧から選んでください。", en: "No places match this theme yet. Please choose from the theme list." },
        estimate: null,
      });
    }

    // 作品名から作る：書かれた名前に合う作品を、倉庫の事実（公式ページか Wikidata で確かめたもの）から探す。外のサイトには問い合わせない
    const workText = String(body.work ?? "").trim().slice(0, 60);
    let workKeys: Set<string> | null = null;
    let workNotice: { ja: string; en: string } | null = null;
    if (workText) {
      const n = normWork(workText);
      const all = (await db.query(`SELECT DISTINCT value, label_ja FROM facts WHERE status='active' AND prop LIKE 'work\\_%'`)).rows as Array<{ value: string; label_ja: string }>;
      // 作品の名前と、別名（Wikidata の別名など。例：SLAM DUNK → スラムダンク）の両方で探す
      const namesOf = (w: { value: string; label_ja: string }) => [w.label_ja, ...(WORK_ALIASES[w.value] ?? [])].map(normWork);
      const exact = all.filter((w) => namesOf(w).includes(n));
      const near = n.length >= 2 ? all.filter((w) => namesOf(w).some((x) => x.includes(n))) : [];
      const hit = exact.length ? exact : near;
      if (!hit.length) {
        return c.json({ routes: [], estimate: null, notice: {
          ja: `「${workText}」という作品は、まだめぐりにありません（公式ページか Wikidata に、撮影場所・舞台の記録がある作品だけを使っています）。`,
          en: `No work named "${workText}" yet (Meguri only uses works whose locations are recorded on official pages or Wikidata).` } });
      }
      workKeys = new Set(hit.map((w) => w.value));
      // 名前の一部で合ったときは、どの作品を使ったかを伝える
      const names = [...new Set(hit.map((w) => w.label_ja))];
      if (!exact.length) workNotice = { ja: `「${workText}」に合う作品：${names.join("・")}`, en: `Works matching "${workText}": ${names.join(", ")}` };
    }

    // 歩いて行ける範囲（使える時間の半分で往復できる距離）の候補を、倉庫から取る
    const speedKmh = pace === "slow" ? 3.2 : pace === "fast" ? 4.8 : 4.0;
    const reachM = Math.min((speedKmh * 1000 * minutes) / 60 / 2, 6000);
    // スポットから出発するときは、そのスポットを立ち寄り先に入れない（出発地点として、もういるので）
    let startPlaceId = typeof body.startPlaceId === "string" ? body.startPlaceId : null;
    /** 必ず1番目に寄る名所（一覧から選んだ場所・作品の場所に、近くの名所を足すとき） */
    const firstReq = typeof body.firstPlaceId === "string" && /^Q\d+$/.test(body.firstPlaceId) ? body.firstPlaceId : null;
    const toCand = (r: Record<string, any>): Candidate => {
      // 年に諸説あるものは、時代順の並べ替えにも時代のテーマにも使わない
      const founded = Number(r.founded_n) === 1 ? r.founded : null;
      return {
        id: r.id, name_ja: r.name_ja, name_en: r.name_en, kind: r.kind as Kind, popularity: r.popularity,
        lat: r.lat, lon: r.lon, founded, heritage: r.heritage,
        tags: tagsOf({
          founded, heritage: r.heritage_q, partOf: r.part_of, deity: r.deity, kind: r.kind, types: r.types,
          works: (r.works as string[]).map((x) => { const [type, key] = x.split(":"); return { type, key }; }),
        }).concat(workKeys && (r.works as string[]).some((x) => workKeys!.has(x.split(":")[1])) ? [WORK_SEARCH_TAG] : []),
      };
    };
    const fetchCands = async (la: number, lo: number) => (await db.query(
      `SELECT ${CAND_COLS} FROM places p
       -- 道の駅は車で寄る場所なので、歩くルートには入れない（地図・検索・スタンプでは出る）
       WHERE p.status='active' AND p.kind <> 'roadside' AND ST_DWithin(p.geom, ST_SetSRID(ST_MakePoint($1,$2),4326)::geography, $3)`,
      [lo, la, reachM],
    )).rows.filter((r) => r.id !== startPlaceId).map(toCand);
    let cands = await fetchCands(lat, lon);
    /** 出発地点を自動で変えたとき、画面に伝える（作品の場所から始める） */
    let startUsed: { lat: number; lon: number; name_ja: string; name_en: string | null; id: string } | null = null;
    /** 作品の場所が遠かったので、出発地点を作品の場所に動かした */
    let workMoved = false;
    // 作品名から作るとき、歩ける範囲にその作品の場所がなければ、出発地点にいちばん近い、その作品の場所から始める
    if (workKeys && !cands.some((x) => x.tags?.includes(WORK_SEARCH_TAG))) {
      const p0 = (await db.query(
        `SELECT p.id, p.name_ja, p.name_en, ST_Y(p.geom::geometry) AS lat, ST_X(p.geom::geometry) AS lon FROM places p
         WHERE p.status='active' AND p.kind <> 'roadside' AND EXISTS (SELECT 1 FROM facts f WHERE f.place_id=p.id AND f.status='active' AND f.prop LIKE 'work\\_%' AND f.value = ANY($1))
         ORDER BY p.geom <-> ST_SetSRID(ST_MakePoint($2,$3),4326)::geography LIMIT 1`,
        [[...workKeys], lon, lat],
      )).rows[0];
      if (p0) {
        startUsed = { lat: p0.lat, lon: p0.lon, name_ja: p0.name_ja, name_en: p0.name_en, id: p0.id };
        lat = p0.lat; lon = p0.lon; startPlaceId = null; workMoved = true;
        cands = await fetchCands(lat, lon);
      }
    }
    // 地域で選んだとき（地図で見ている場所・地名で探した場所）は、出発地点を選ばなくてよい。
    // その地域で、テーマに合う名所のうち「人気 ÷ (1 + 真ん中からの km)」がいちばん大きいところから始める
    if (body.startAt === "spot" && !startUsed) {
      const fitsTheme = (x: Candidate) => (workKeys ? x.tags?.includes(WORK_SEARCH_TAG) : tag ? x.tags?.includes(tag) : theme.kinds ? theme.kinds.includes(x.kind) : true);
      const center = { lat, lon };
      const best = cands.filter(fitsTheme).map((x) => ({ x, score: (x.popularity + 1) / (1 + haversineM(center, x) / 1000) })).sort((a, b) => b.score - a.score)[0]?.x;
      if (best) {
        startUsed = { lat: best.lat, lon: best.lon, name_ja: best.name_ja, name_en: best.name_en, id: best.id };
        lat = best.lat; lon = best.lon; startPlaceId = null;
        cands = await fetchCands(lat, lon);
      }
    }
    /**
     * 歩ける範囲にテーマに合う場所がないときの、出発地点に近い順の候補（5か所）。押すとそこから作れる。
     * 近い 4000か所を距離の順に取り、ルートと同じ決め方（tagsOf・種類）で合うものだけを残す
     */
    const suggestNear = async () => {
      const near = (await db.query(
        `SELECT ${CAND_COLS}, ST_Distance(p.geom, ST_SetSRID(ST_MakePoint($1,$2),4326)::geography) AS dist FROM places p
         WHERE p.status='active' AND p.kind <> 'roadside'
         ORDER BY p.geom <-> ST_SetSRID(ST_MakePoint($1,$2),4326)::geography LIMIT 4000`,
        [lon, lat],
      )).rows;
      const fits = (x: Candidate) => (tag ? x.tags?.includes(tag) : theme.kinds ? theme.kinds.includes(x.kind) : true);
      return near.map((r) => ({ c: toCand(r), km: Math.round(Number(r.dist) / 100) / 10 })).filter((x) => fits(x.c)).slice(0, 5)
        .map((x) => ({ id: x.c.id, name_ja: x.c.name_ja, name_en: x.c.name_en, lat: x.c.lat, lon: x.c.lon, km: x.km }));
    };

    // 近くに1件もないとき：対応している地域の外にいる。いちばん近いスポットまでの距離を返して、画面で案内する
    if (cands.length === 0) {
      const near = await db.query(
        `SELECT round(min(ST_Distance(geom, ST_SetSRID(ST_MakePoint($1,$2),4326)::geography)))::int AS m FROM places WHERE status='active'`,
        [lon, lat],
      );
      const nearestKm = Math.round((near.rows[0]?.m ?? 0) / 1000);
      const area = coveredNames();
      return c.json({
        routes: [],
        outOfArea: { nearestKm },
        suggest: await suggestNear(),
        notice: {
          ja: `出発地点の近くには、まだスポットがありません（いちばん近いスポットまで約${nearestKm}km）。めぐりが今対応している地域は、${area.ja}です。上の「出発地点」で、近くの駅を選んでください。`,
          en: `There are no places near your start point yet (the nearest is about ${nearestKm} km away). Meguri currently covers: ${area.en}. Choose a nearby station under "Start from" above.`,
        },
        estimate: null,
      });
    }

    const req = { start: { lat, lon }, minutes, pace, kinds: workKeys ? null : theme.kinds, tag: workKeys ? WORK_SEARCH_TAG : tag, historyBoost: theme.historyBoost, avoidCrowds: Boolean(body.avoidCrowds), first: startUsed?.id ?? firstReq };
    // 「もっと見る」：歩ける範囲の外も含めて、テーマに合う名所を出発地点から近い順に返す（100km・200か所まで）。ルートは作らない
    if (body.nearbyWide === true) {
      const wide = (await db.query(
        `SELECT ${CAND_COLS} FROM places p
         WHERE p.status='active' AND p.kind <> 'roadside' AND ST_DWithin(p.geom, ST_SetSRID(ST_MakePoint($1,$2),4326)::geography, 100000)
         ORDER BY p.geom <-> ST_SetSRID(ST_MakePoint($1,$2),4326)::geography LIMIT 1000`,
        [lon, lat],
      )).rows.filter((r) => r.id !== startPlaceId).map(toCand);
      return c.json({ nearby: nearbyList(wide, req, 200) });
    }
    // 歩く時間は、道のりの表（walk_pairs）を使う。表にない組と出発地点は、直線×1.3 の目安のまま（walk-table.ts）
    const pairs = await loadWalkPairs(cands.map((x) => x.id)).catch((e) => { console.error(e); return new Map() as WalkPairs; });
    const routes = planRoutes(cands, req, tableWalk(pairs, pace));
    // ルートに入らなかった名所を「＋追加」で選べるように、テーマに合う近くの名所（出発地点から近い順）
    const nearby = routes.length ? nearbyList(cands, req) : [];
    const suggest = routes.length === 0 && (tag || theme.kinds) ? await suggestNear() : [];
    return c.json({
      routes, suggest, startUsed, nearby,
      notice: workMoved && startUsed && routes.length
        ? { ja: `出発地点の近くに「${workText}」の場所がないので、いちばん近い「${startUsed.name_ja}」から始めます。`, en: `No places for "${workText}" near your start, so the route starts at ${startUsed.name_en ?? startUsed.name_ja}, the nearest one.` }
        : workKeys && routes.length
        ? workNotice ?? { ja: `「${workText}」の舞台・ロケ地をめぐります。出典は各スポットの「事実」から開けます。`, en: `Visiting the places of "${workText}". Open the source from "Facts" on each place.` }
        : routes.length === 0 && (theme.kinds || tag || workKeys)
        ? suggest.length
          ? { ja: "出発地点から歩ける範囲に、このテーマに合う名所がありませんでした。下の、近い順の場所を押すと、そこから始まるルートを作ります。", en: "No matching places within walking range. Tap one of the nearest places below to start a route there." }
          : { ja: "出発地点から歩ける範囲に、このテーマに合う名所が足りませんでした。出発地点か時間を変えてみてください。", en: "Not enough places for this theme within walking range. Try another start point or more time." }
        : tag && isTagTheme(tag) && !WORK_TYPES.includes(tag)
          ? { ja: `「${TAG_THEMES[tag].ja}」は、Wikidata の事実（出典つき）から選んでいます。くわしくは各スポットの「事実」を見てください。`, en: `"${TAG_THEMES[tag].en}" is chosen from sourced Wikidata facts. See "Facts" on each place.` }
          : tag
            ? { ja: "作品とのつながりは、作品や名所の公式ページか、Wikidata（撮影場所・舞台の記録）に載っているものだけを使っています。各名所の「事実」から出典を開けます。", en: "Links to works come only from official pages of the work or the place, or from Wikidata (filming location / narrative location). Open the source from \"Facts\" on each place." }
            : null,
      estimate: { ja: "歩く時間は、道に沿った距離（道のりの表）で出した目安です。表にない区間は、まっすぐの距離の1.3倍で出しています。実際の道順と時間は「Googleマップで道順を見る」で確かめてください。", en: "Walking times are estimates based on distances along the roads. Where no road distance is available, they use 1.3× the straight-line distance. Check the actual route and time with \"Open walking directions in Google Maps\"." },
    });
  });

  /** チェックイン：スポットから半径○m以内にいれば、スタンプを押す */
  app.post("/checkin", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const lat = num(body.lat), lon = num(body.lon);
    const deviceId = String(body.deviceId ?? "");
    const placeId = String(body.placeId ?? "");
    if (!/^[\w-]{8,64}$/.test(deviceId) || !/^Q\d+$/.test(placeId) || !isLat(lat) || !isLon(lon)) {
      return c.json({ error: "入力が正しくありません" }, 400);
    }
    const pt = "ST_SetSRID(ST_MakePoint($2,$3),4326)::geography";
    const { rows } = await db.query(
      `SELECT round(ST_Distance(geom, ${pt}))::int AS distance_m FROM places WHERE id=$1 AND status='active'`,
      [placeId, lon, lat],
    );
    if (!rows[0]) return c.json({ error: "名所が見つかりません" }, 404);
    const distanceM: number = rows[0].distance_m;
    if (distanceM > config.checkinRadiusM) {
      return c.json({ ok: false, distanceM, radiusM: config.checkinRadiusM });
    }
    const ins = await db.query(
      `INSERT INTO stamps (device_id, place_id, geom) VALUES ($1,$2,ST_SetSRID(ST_MakePoint($3,$4),4326)::geography)
       ON CONFLICT (device_id, place_id) DO NOTHING RETURNING created_at`,
      [deviceId, placeId, lon, lat],
    );
    return c.json({ ok: true, distanceM, radiusM: config.checkinRadiusM, already: ins.rowCount === 0 });
  });

  app.get("/stamps", async (c) => {
    const deviceId = c.req.query("deviceId") ?? "";
    if (!/^[\w-]{8,64}$/.test(deviceId)) return c.json({ error: "deviceId が正しくありません" }, 400);
    const { rows } = await db.query(
      `SELECT s.place_id, p.name_ja, p.name_en, s.created_at,
              ST_Y(p.geom::geometry) AS lat, ST_X(p.geom::geometry) AS lon FROM stamps s JOIN places p ON p.id=s.place_id
       WHERE s.device_id=$1 ORDER BY s.created_at`,
      [deviceId],
    );
    return c.json({ stamps: rows });
  });

  // ---- ユーザーが登録する聖地 ----
  // 登録も「ここだった・違った」も、現地にいる人だけ。確認する人がいないので、報告1件か「違った」2件ですぐ隠す
  app.get("/seichi-works", (c) => {
    c.header("Cache-Control", "public, max-age=3600");
    return c.json({ works: SEICHI_WORKS.list });
  });

  app.get("/user-spots", async (c) => {
    const b = String(c.req.query("bbox") ?? "").split(",").map(Number);
    if (b.length !== 4 || !b.every(Number.isFinite) || b[2] - b[0] > 2 || b[3] - b[1] > 2) return c.json({ spots: [] });
    const deviceId = String(c.req.query("deviceId") ?? "");
    const { rows } = await db.query(
      `SELECT s.id, s.work_key, s.work_name, s.name, s.episode, s.source, s.place_qid, ST_Y(s.geom::geometry) AS lat, ST_X(s.geom::geometry) AS lon, s.created_at,
              (s.device_id = $5) AS mine,
              (SELECT count(*) FROM user_spot_votes v WHERE v.spot_id=s.id AND v.vote='here')::int AS here,
              (SELECT vote FROM user_spot_votes v WHERE v.spot_id=s.id AND v.device_id=$5) AS my_vote
       FROM user_spots s
       WHERE s.status='active' AND s.geom && ST_MakeEnvelope($1,$2,$3,$4,4326)::geography
       ORDER BY s.created_at DESC LIMIT 300`,
      [b[0], b[1], b[2], b[3], deviceId],
    );
    return c.json({ spots: rows });
  });

  app.post("/user-spots", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const lat = num(body.lat), lon = num(body.lon);
    const deviceId = String(body.deviceId ?? "");
    const work = SEICHI_WORKS.byKey.get(String(body.workKey ?? ""));
    const name = cleanName(body.name, USER_SPOT.maxName);
    const episode = body.episode ? cleanName(body.episode, USER_SPOT.maxEpisode) : null;
    if (!/^[\w-]{8,64}$/.test(deviceId) || !isLat(lat) || !isLon(lon)) return c.json({ error: "bad" }, 400);
    if (!work) return c.json({ error: "work" }, 400);
    if (!name || (body.episode && !episode)) return c.json({ error: "name" }, 400);
    const today = await db.query(`SELECT count(*)::int AS n FROM user_spots WHERE device_id=$1 AND created_at > now() - interval '24 hours'`, [deviceId]);
    if (today.rows[0].n >= USER_SPOT.perDay) return c.json({ error: "limit" }, 429);
    const pt = "ST_SetSRID(ST_MakePoint($2,$3),4326)::geography";
    const dup = await db.query(`SELECT id FROM user_spots WHERE status='active' AND work_key=$1 AND ST_DWithin(geom, ${pt}, ${USER_SPOT.dupM}) LIMIT 1`, [work.k, lon, lat]);
    if (dup.rows[0]) return c.json({ ok: false, already: dup.rows[0].id });
    const ins = await db.query(
      `INSERT INTO user_spots (work_key, work_name, name, episode, geom, device_id) VALUES ($1,$4,$5,$6,${pt},$7) RETURNING id`,
      [work.k, lon, lat, work.ja, name, episode, deviceId],
    );
    return c.json({ ok: true, id: ins.rows[0].id });
  });

  app.post("/user-spots/:id/vote", async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json().catch(() => ({}));
    const lat = num(body.lat), lon = num(body.lon);
    const deviceId = String(body.deviceId ?? "");
    const vote = body.vote === "here" ? "here" : body.vote === "not" ? "not" : null;
    if (!Number.isInteger(id) || !vote || !/^[\w-]{8,64}$/.test(deviceId) || !isLat(lat) || !isLon(lon)) return c.json({ error: "bad" }, 400);
    const { rows } = await db.query(
      `SELECT device_id, round(ST_Distance(geom, ST_SetSRID(ST_MakePoint($2,$3),4326)::geography))::int AS d FROM user_spots WHERE id=$1 AND status='active'`,
      [id, lon, lat],
    );
    if (!rows[0]) return c.json({ error: "gone" }, 404);
    if (rows[0].device_id === deviceId) return c.json({ error: "own" }, 400);
    if (rows[0].d > USER_SPOT.radiusM) return c.json({ ok: false, distanceM: rows[0].d, radiusM: USER_SPOT.radiusM });
    const ins = await db.query(`INSERT INTO user_spot_votes (spot_id, device_id, vote) VALUES ($1,$2,$3) ON CONFLICT (spot_id, device_id) DO NOTHING`, [id, deviceId, vote]);
    const n = await db.query(`SELECT count(*) FILTER (WHERE vote='not')::int AS not FROM user_spot_votes WHERE spot_id=$1`, [id]);
    if (hideByVotes(n.rows[0].not)) await db.query(`UPDATE user_spots SET status='hidden' WHERE id=$1`, [id]);
    return c.json({ ok: true, already: ins.rowCount === 0, hidden: hideByVotes(n.rows[0].not) });
  });

  app.post("/user-spots/:id/report", async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json().catch(() => ({}));
    const reason = (REPORT_REASONS as readonly string[]).includes(body.reason) ? String(body.reason) : null;
    if (!Number.isInteger(id) || !reason) return c.json({ error: "bad" }, 400);
    const r = await db.query(`UPDATE user_spots SET status='hidden' WHERE id=$1 RETURNING id`, [id]);
    if (r.rows[0]) await db.query(`INSERT INTO user_spot_reports (spot_id, reason) VALUES ($1,$2)`, [id, reason]);
    return c.json({ ok: true });
  });

  /** 間違いの報告：すぐに解説を非表示にする（確認する人がいないので、安全な側に倒す） */
  app.post("/reports", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const placeId = String(body.placeId ?? "");
    const lang = body.lang === "en" ? "en" : "ja";
    if (!/^Q\d+$/.test(placeId)) return c.json({ error: "placeId が正しくありません" }, 400);
    await db.query(`INSERT INTO reports (place_id, lang, reason) VALUES ($1,$2,$3)`, [placeId, lang, String(body.reason ?? "").slice(0, 500)]);
    await db.query(`UPDATE texts SET status='hidden' WHERE place_id=$1 AND lang=$2`, [placeId, lang]);
    return c.json({ ok: true });
  });

  /** 非表示になった解説の一覧。配るファイルは夜にしか更新されないので、画面はこれを見て隠す */
  app.get("/hidden", async (c) => {
    const { rows } = await db.query(`SELECT DISTINCT place_id, lang FROM texts WHERE status='hidden'`);
    return c.json({ hidden: rows });
  });

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "サーバーでエラーが起きました" }, 500);
  });
  return app;
}
