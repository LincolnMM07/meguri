/**
 * 名所に足す情報を、まとめて取る（fetch のあとに1回。結果は ingest/cache/enrich_*.json に保存し、続きから取れる）
 *
 *   1. Wikidata：終わった記録（終了時期 P582 が付いたもの。例：焼ける前の金閣の「国宝」。1951年より前に始まった「国宝」＝旧国宝も）、
 *      写真（P18）、公式サイト（P856）
 *      → 1回に 150件ずつ、SPARQL でまとめて聞く
 *   2. Wikimedia Commons：写真の作者・ライセンス（表示するのが決まり）。50枚ずつ
 *   3. Wikipedia：記事の冒頭の文（日本語・英語）。20件ずつ
 *   4. Wikipedia（日本語）：この60日に記事が読まれた回数（人気の目安）。50件ずつ（--steps=pv。取った日も残す）
 *      季節（紅葉など）やニュースで上下するので、地図のデータを取り直すときに、これも取り直す（--steps=pv --refresh-pv）
 *
 * 相手のサーバーに負担をかけないよう、問い合わせのあいだは 2秒あける。
 * 使い方：npm run enrich --workspace=ingest
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, PROPS } from "./fetch-shared.js";

const UA = "MeguriBot/0.2 (https://d3q2pdl2rn8h1g.cloudfront.net; portfolio project; small batched requests)";
const WAIT = 2000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const readJson = <T>(f: string, d: T): T => (existsSync(f) ? (JSON.parse(readFileSync(f, "utf-8")) as T) : d);

export const ENRICH_WD = join(CACHE, "enrich_wd.json");
export const ENRICH_IMG = join(CACHE, "enrich_img.json");
export const ENRICH_WP = join(CACHE, "enrich_wp.json");
export const ENRICH_PV = join(CACHE, "enrich_pv.json");
/** 日本語版 Wikipedia で、この60日に読まれた回数（at＝取った日） */
export type PageViews = { views: number; at: string };

/** Wikidata から：終わった記録（[性質, 値] の組）、写真のファイル名、公式サイト */
export type WdExtra = { ended: Array<[string, string]>; image?: string; website?: string };
/** Commons の写真：小さい画像の URL、元のページ、作者、ライセンス */
export type ImgInfo = { thumb: string; page: string; artist: string; license: string; licenseUrl: string | null } | null;
/** Wikipedia の冒頭の文 */
export type WpExtract = { ja?: string; en?: string };

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { ...init, headers: { "User-Agent": UA, Accept: "application/json", ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(90000) });
    if (r.ok) return r.json();
    if (r.status === 429 || r.status >= 500) { await sleep(WAIT * (i + 2) * 2); continue; }
    throw new Error(`${r.status} ${url.slice(0, 120)}`);
  }
  throw new Error(`何度やっても取れない：${url.slice(0, 120)}`);
}

/** HTML の印を外して、短い文にする（Commons の作者名は HTML で書かれていることが多い） */
const plain = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

/** 冒頭の文を、はじめの数文（長すぎないところ）で切る */
export function firstSentences(text: string, lang: "ja" | "en", max = lang === "ja" ? 160 : 320): string | null {
  const t = text.replace(/\s+/g, " ").replace(/\s*[（(][^（）()]*[)）]/g, (m) => (m.length > 40 ? "" : m)).trim();
  if (!t) return null;
  const parts = lang === "ja" ? t.split(/(?<=。)/) : t.split(/(?<=\.)\s+(?=[A-Z])/);
  let out = "";
  for (const p of parts) {
    if (out && (out + p).length > max) break;
    out += (lang === "en" && out ? " " : "") + p;
    if (out.length > max) break;
  }
  return out.length > max * 1.6 ? null : out.trim();
}

async function stepWikidata(ids: string[]) {
  const done = readJson<Record<string, WdExtra>>(ENRICH_WD, {});
  const todo = ids.filter((q) => !(q in done));
  const props = Object.keys(PROPS);
  console.log(`Wikidata：のこり ${todo.length} 件`);
  for (const part of chunks(todo, 150)) {
    const values = part.map((q) => `wd:${q}`).join(" ");
    const q = `SELECT ?item ?pid ?v ?old ?img ?site WHERE {
      VALUES ?item { ${values} }
      { VALUES ?pid { ${props.map((p) => `"${p}"`).join(" ")} }
        BIND(IRI(CONCAT("http://www.wikidata.org/prop/", ?pid)) AS ?p)
        BIND(IRI(CONCAT("http://www.wikidata.org/prop/statement/", ?pid)) AS ?ps)
        ?item ?p ?st . ?st ?ps ?v ; pq:P582 ?end . }
      UNION { ?item p:P1435 ?old . ?old ps:P1435 wd:Q1139795 ; pq:P580 ?oldStart . FILTER(YEAR(?oldStart) < 1951) }
      UNION { ?item wdt:P18 ?img . }
      UNION { ?item wdt:P856 ?site . }
    }`;
    const r = (await getJson("https://query.wikidata.org/sparql", {
      method: "POST", body: new URLSearchParams({ query: q, format: "json" }),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    })) as { results: { bindings: Array<Record<string, { value: string }>> } };
    for (const id of part) done[id] = { ended: [] };
    for (const b of r.results.bindings) {
      const id = b.item.value.split("/").pop()!;
      const e = done[id];
      if (b.pid) {
        const v = b.v.value.startsWith("http://www.wikidata.org/entity/") ? b.v.value.split("/").pop()! : b.v.value;
        e.ended.push([b.pid.value, v]);
      }
      // 今の法律（1950年の文化財保護法）より前の「国宝」（旧国宝）は、今の国宝ではない（例：戦争で焼けた首里城）
      if (b.old) e.ended.push(["P1435", "Q1139795"]);
      // 写真は1枚目だけ（ファイル名）
      if (b.img && !e.image) e.image = decodeURIComponent(b.img.value.split("/Special:FilePath/").pop()!).replace(/_/g, " ");
      if (b.site && !e.website && /^https?:\/\//.test(b.site.value)) e.website = b.site.value;
    }
    writeFileSync(ENRICH_WD, JSON.stringify(done));
    await sleep(WAIT);
  }
  return done;
}

async function stepImages(files: string[]) {
  const done = readJson<Record<string, ImgInfo>>(ENRICH_IMG, {});
  const todo = [...new Set(files)].filter((f) => !(f in done));
  console.log(`Commons の写真：のこり ${todo.length} 枚`);
  for (const part of chunks(todo, 50)) {
    const u = "https://commons.wikimedia.org/w/api.php?" + new URLSearchParams({
      action: "query", format: "json", formatversion: "2", prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "640",
      iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl|UsageTerms", titles: part.map((f) => `File:${f}`).join("|"),
    });
    const r = (await getJson(u)) as { query: { normalized?: Array<{ from: string; to: string }>; pages: Array<{ title: string; missing?: boolean; imageinfo?: Array<{ thumburl?: string; descriptionurl: string; extmetadata?: Record<string, { value: string }> }> }> } };
    const back = new Map((r.query.normalized ?? []).map((n) => [n.to, n.from]));
    for (const f of part) done[f] = null;
    for (const p of r.query.pages) {
      const name = (back.get(p.title) ?? p.title).replace(/^File:/, "");
      const ii = p.imageinfo?.[0];
      const m = ii?.extmetadata ?? {};
      const license = plain(m.LicenseShortName?.value ?? "");
      const artist = plain(m.Artist?.value ?? "");
      // ライセンスが読めないもの・小さい画像がないものは使わない
      if (!ii?.thumburl || !license) continue;
      done[name] = { thumb: ii.thumburl, page: ii.descriptionurl, artist: artist.slice(0, 80) || "Wikimedia Commons", license, licenseUrl: m.LicenseUrl?.value ?? null };
    }
    writeFileSync(ENRICH_IMG, JSON.stringify(done));
    await sleep(WAIT);
  }
  return done;
}

async function stepWikipedia(titles: Record<string, { ja?: string; en?: string }>) {
  const done = readJson<Record<string, WpExtract>>(ENRICH_WP, {});
  for (const lang of ["ja", "en"] as const) {
    const todo = Object.entries(titles).filter(([id, t]) => t[lang] && !(done[id] && lang in done[id]));
    console.log(`Wikipedia（${lang}）：のこり ${todo.length} 件`);
    for (const part of chunks(todo, 20)) {
      const u = `https://${lang}.wikipedia.org/w/api.php?` + new URLSearchParams({
        action: "query", format: "json", formatversion: "2", prop: "extracts", exintro: "1", explaintext: "1", exlimit: "20", redirects: "1",
        titles: part.map(([, t]) => t[lang]!).join("|"),
      });
      const r = (await getJson(u)) as { query: { normalized?: Array<{ from: string; to: string }>; redirects?: Array<{ from: string; to: string }>; pages: Array<{ title: string; extract?: string }> } };
      const byTitle = new Map(r.query.pages.map((p) => [p.title, p.extract ?? ""]));
      const follow = (t: string) => {
        for (const n of r.query.normalized ?? []) if (n.from === t) t = n.to;
        for (const n of r.query.redirects ?? []) if (n.from === t) t = n.to;
        return t;
      };
      for (const [id, t] of part) {
        const text = byTitle.get(follow(t[lang]!)) ?? "";
        (done[id] ??= {})[lang] = firstSentences(text, lang) ?? undefined;
        if (done[id][lang] === undefined) done[id][lang] = "";
      }
      writeFileSync(ENRICH_WP, JSON.stringify(done));
      await sleep(WAIT);
    }
  }
  return done;
}

/** 日本語版 Wikipedia の記事が、この60日に読まれた回数。転送（別名の記事）は、転送先の数を使う */
async function stepPageviews(titles: Record<string, { ja?: string; en?: string }>, refresh: boolean) {
  const done: Record<string, PageViews> = refresh ? {} : readJson<Record<string, PageViews>>(ENRICH_PV, {});
  const today = new Date().toISOString().slice(0, 10);
  const todo = Object.entries(titles).filter(([id, t]) => t.ja && !done[id]);
  console.log(`Wikipedia の読まれた回数：のこり ${todo.length} 件（${Math.ceil(todo.length / 50)} 回以上の問い合わせ）`);
  for (const part of chunks(todo, 50)) {
    const views = new Map<string, number>();
    const normalized: Array<{ from: string; to: string }> = [], redirects: Array<{ from: string; to: string }> = [];
    let cont: Record<string, string> = {};
    // 1回で全部の答えが来ないことがある（continue）。終わるまで続きを聞く
    for (let guard = 0; guard < 20; guard++) {
      const u = "https://ja.wikipedia.org/w/api.php?" + new URLSearchParams({
        action: "query", format: "json", formatversion: "2", prop: "pageviews", redirects: "1",
        titles: part.map(([, t]) => t.ja!).join("|"), ...cont,
      });
      const r = (await getJson(u)) as { continue?: Record<string, string>; query: { normalized?: typeof normalized; redirects?: typeof redirects; pages: Array<{ title: string; pageviews?: Record<string, number | null> }> } };
      normalized.push(...(r.query.normalized ?? [])); redirects.push(...(r.query.redirects ?? []));
      for (const p of r.query.pages) if (p.pageviews) views.set(p.title, Object.values(p.pageviews).reduce<number>((a, v) => a + (v ?? 0), 0));
      await sleep(WAIT);
      if (!r.continue) break;
      cont = r.continue;
    }
    const follow = (t: string) => {
      for (const n of normalized) if (n.from === t) t = n.to;
      for (const n of redirects) if (n.from === t) t = n.to;
      return t;
    };
    for (const [id, t] of part) done[id] = { views: views.get(follow(t.ja!)) ?? 0, at: today };
    writeFileSync(ENRICH_PV, JSON.stringify(done));
  }
  return done;
}

async function main() {
  const steps = new Set((process.argv.find((a) => a.startsWith("--steps="))?.slice(8) ?? "wd,img,wp,pv").split(","));
  // 対象：倉庫に入っている名所（load.ts が書き出す一覧）と、Wikipedia の記事名
  const index = readJson<Record<string, string>>(join(CACHE, "places_index.json"), {});
  const ids = Object.keys(index);
  if (!ids.length) throw new Error("places_index.json がありません。先に load を1回動かしてください");
  const wd = steps.has("wd") ? await stepWikidata(ids) : readJson<Record<string, WdExtra>>(ENRICH_WD, {});
  if (steps.has("img")) await stepImages(ids.map((q) => wd[q]?.image).filter(Boolean) as string[]);
  if (steps.has("wp")) {
    const titles = readJson<Record<string, { ja?: string; en?: string }>>(join(CACHE, "places_titles.json"), {});
    await stepWikipedia(titles);
  }
  if (steps.has("pv")) {
    const titles = readJson<Record<string, { ja?: string; en?: string }>>(join(CACHE, "places_titles.json"), {});
    await stepPageviews(titles, process.argv.includes("--refresh-pv"));
  }
  const ended = Object.values(wd).reduce((n, e) => n + e.ended.length, 0);
  console.log(`できました：終わった記録 ${ended} 件、写真 ${Object.values(wd).filter((e) => e.image).length} 件、公式サイト ${Object.values(wd).filter((e) => e.website).length} 件`);
}

if (process.argv[1] && /enrich\.(ts|js)$/.test(process.argv[1])) main().catch((e) => { console.error(e); process.exit(1); });
