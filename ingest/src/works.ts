/**
 * 作品の舞台（アニメ・ゲームなど）を確かめる。
 *
 * ingest/data/works.json に「作品・スポット・公式ページのURL」を書いておく。
 * このスクリプトは、そのページを実際に取りに行き、次の全部を満たすものだけを「確かめ済み」にする：
 *   1. ページが開ける（転送されても、同じサイトの中にとどまる）
 *   2. ページの本文に、作品名とスポット名の両方が載っている
 *   3. 2つの名前が近く（WINDOW 文字以内）に出てくる（関係のない段落どうしの、たまたまの一致を防ぐ）
 * 結果は ingest/cache/works_verified.json に書く。倉庫に入れるのは load.ts（確かめ済みのものだけ）。
 * ページの文章そのものは保存しない（「この作品とこの場所がつながっている」という事実と、URL だけを持つ）。
 *
 * Wikidata のつながり（wdProp があるもの：撮影場所 P915・舞台 P840）は、ページの文を見る代わりに、
 * Wikidata の作品の項目に、その場所を指す記録（「非推奨」でないもの）があり、作品の日本語名が合っているかを確かめる。
 *
 * 使い方：npm run works --workspace=ingest
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE } from "./fetch-shared.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const WORKS_FILE = join(HERE, "..", "data", "works.json");
export const VERIFIED_FILE = join(CACHE, "works_verified.json");
/** 倉庫に入っているスポットの ID と名前（load.ts が書き出す） */
export const PLACES_INDEX = join(CACHE, "places_index.json");
const UA = "MeguriBot/0.1 (https://d3q2pdl2rn8h1g.cloudfront.net; portfolio project; checks that official pages mention a place)";
const WINDOW = 400;

export type WorkType = "anime" | "game" | "film" | "drama" | "movie" | "literature" | "stage";
export type WorksFile = {
  works: Record<string, { type: WorkType; ja: string; en?: string; aliases?: string[] }>;
  // onePage：そのページが1つの作品だけのページ（京都市のロケ地のページなど）。このときは「近くに出てくるか」を見ない
  // wdProp：Wikidata の作品の項目の、場所を指す性質（P915 撮影場所・P840 舞台）。url は作品の項目のページ
  links: Array<{ work: string; place: string; url: string; site: string; placeAliases?: string[]; onePage?: boolean; wdProp?: "P915" | "P840" | "P1441" }>;
};
export type Verified = {
  checkedAt: string;
  links: Array<{ work: string; place: string; url: string; site: string; ok: boolean; reason: string }>;
};

/** 比べやすい形にする：タグを消し、全角半角をそろえ、空白をなくす */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}
const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

/** 2つの名前のどれかどうしが、window 文字以内に出てくるか */
export function nearEachOther(text: string, as: string[], bs: string[], window = WINDOW): boolean {
  const pos = (names: string[]) => names.flatMap((n) => {
    const k = norm(n); const out: number[] = [];
    if (!k) return out;
    for (let i = text.indexOf(k); i >= 0; i = text.indexOf(k, i + 1)) out.push(i);
    return out;
  });
  const pa = pos(as), pb = pos(bs);
  return pa.some((a) => pb.some((b) => Math.abs(a - b) <= window));
}

/** 文字コードを見て、本文を読む（古い日本のサイトは Shift_JIS のことがある） */
async function getPage(url: string): Promise<{ html: string; finalUrl: string }> {
  const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ja,en;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const head = new TextDecoder("latin1").decode(buf.slice(0, 4000));
  const cs = (/charset=([\w-]+)/i.exec(res.headers.get("content-type") ?? "")?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8").toLowerCase();
  const enc = /shift|sjis/.test(cs) ? "shift_jis" : /euc/.test(cs) ? "euc-jp" : "utf-8";
  return { html: new TextDecoder(enc).decode(buf), finalUrl: res.url };
}

const siteOf = (u: string) => new URL(u).hostname.replace(/^www\./, "");

async function main() {
  const data = JSON.parse(readFileSync(WORKS_FILE, "utf-8")) as WorksFile;
  if (!existsSync(PLACES_INDEX)) throw new Error(`${PLACES_INDEX} がありません。先に npm run load -w ingest を流してください`);
  const placeName = new Map(Object.entries(JSON.parse(readFileSync(PLACES_INDEX, "utf-8")) as Record<string, string>));

  const out: Verified = { checkedAt: new Date().toISOString(), links: [] };
  const pages = new Map<string, { text: string; finalUrl: string } | Error>();
  for (const l of data.links) {
    const w = data.works[l.work];
    const pname = placeName.get(l.place);
    let ok = false, reason = "";
    if (!w) reason = "作品が works にない";
    else if (!pname) reason = "スポットが倉庫にない";
    else if (l.wdProp) {
      // Wikidata：作品の項目を読み、その場所を指す記録があるかを見る
      const qid = /\/wiki\/(Q\d+)$/.exec(l.url)?.[1];
      type WdEntity = { labels?: Record<string, { value: string }>; claims?: Record<string, Array<{ rank: string; mainsnak: { datavalue?: { value: { id?: string } } } }>> };
      const entity = async (id: string) => Object.values(((await (await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${id}.json`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) })).json()) as { entities: Record<string, WdEntity> }).entities)[0];
      try {
        if (!qid) throw new Error("URL が Wikidata の項目ではない");
        // P915・P840 は作品の項目に、P1441（作品に登場する）は名所の項目に書かれている
        const workQid = l.wdProp === "P1441" ? l.work.replace(/^wd-q/, "Q") : qid;
        const holder = await entity(qid);
        const target = l.wdProp === "P1441" ? workQid : l.place;
        const has = (holder.claims?.[l.wdProp] ?? []).some((c) => c.rank !== "deprecated" && c.mainsnak.datavalue?.value?.id === target);
        const workEntity = l.wdProp === "P1441" ? (await new Promise((r) => setTimeout(r, 1500)), await entity(workQid)) : holder;
        if (!has) reason = `Wikidata に ${l.wdProp} の記録がない`;
        else if (workEntity.labels?.ja?.value !== w.ja) reason = `作品の日本語名が違う（${workEntity.labels?.ja?.value ?? "なし"}）`;
        else { ok = true; reason = "OK"; }
      } catch (err) { reason = `読めない（${(err as Error).message}）`; }
      await new Promise((r) => setTimeout(r, 1500));
    }
    else {
      if (!pages.has(l.url)) {
        try { const p = await getPage(l.url); pages.set(l.url, { text: plainText(p.html), finalUrl: p.finalUrl }); }
        catch (e) { pages.set(l.url, e as Error); }
        await new Promise((r) => setTimeout(r, 1500)); // 相手のサイトに負担をかけない
      }
      const p = pages.get(l.url)!;
      const workNames = [w.ja, ...(w.aliases ?? [])];
      const placeNames = [pname, ...(l.placeAliases ?? [])];
      if (p instanceof Error) reason = `開けない（${p.message}）`;
      else if (siteOf(p.finalUrl) !== siteOf(l.url)) reason = `別のサイトに転送された（${siteOf(p.finalUrl)}）`;
      else if (!workNames.some((n) => p.text.includes(norm(n)))) reason = "作品名が載っていない";
      else if (!placeNames.some((n) => p.text.includes(norm(n)))) reason = "スポット名が載っていない";
      else if (!l.onePage && !nearEachOther(p.text, workNames, placeNames)) reason = `両方載っているが、${WINDOW}文字以内に近くない`;
      else { ok = true; reason = "OK"; }
    }
    out.links.push({ ...l, ok, reason });
    console.log(`${ok ? "✓" : "✗"} ${w?.ja ?? l.work} × ${pname ?? l.place}  ${reason}  ${l.url}`);
  }
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(VERIFIED_FILE, JSON.stringify(out, null, 2));
  const n = out.links.filter((l) => l.ok).length;
  console.log(`\n確かめ済み ${n} / ${out.links.length} 件 → ${VERIFIED_FILE}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
