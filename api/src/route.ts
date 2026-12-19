/**
 * ルート3案の計算（AIは使わない）。
 *
 * 「時間内に、点数の合計が一番大きくなるようにスポットを選んで回る」問題（オリエンテーリング問題）を、
 * 簡単な方法で解く：
 *   1. 「点数 ÷ 増える時間」が一番よいスポットを、一番よい位置に差し込む。時間がなくなるまで繰り返す
 *   2. 2-opt（2か所の間の順番を逆にして、歩く時間が短くなれば採用）で順番を整える
 *   3. 全部のスポットに建てられた年があり、時代順に回っても時間が大きく増えないなら、時代順にする（物語のある順番）
 *
 * 歩く時間は、今は「直線距離 × 1.3 ÷ 歩く速さ」の目安。WalkTime を差し替えれば、
 * OpenRouteService や pgRouting の本物の歩く時間に替えられる。
 */
export type Kind = "shrine" | "temple" | "castle" | "garden" | "museum" | "onsen" | "roadside" | "spot";
export type Pace = "slow" | "normal" | "fast";
export type LatLon = { lat: number; lon: number };
export type Candidate = LatLon & {
  id: string; name_ja: string; name_en: string | null; kind: Kind;
  popularity: number; founded: number | null; heritage: boolean;
  tags?: string[];           // 事実から決まるテーマ（時代・国宝・霊場など）。TAG_THEMES のキー
};
export type RouteRequest = {
  start: LatLon; minutes: number; pace: Pace;
  kinds: Kind[] | null;      // テーマに合う種類（null ならすべて）
  tag?: string | null;       // 事実から決まるテーマ。指定があれば、そのタグを持つスポットだけを使う
  historyBoost: boolean;     // 「歴史」のテーマなら、年や文化財の事実があるスポットを上げる
  avoidCrowds: boolean;
  first?: string | null;     // 必ず1番目に寄る名所（地域や作品から自動で選んだ始めの名所）
};
export type Variant = "classic" | "hidden" | "relaxed";
export type Stop = { id: string; name_ja: string; name_en: string | null; kind: Kind; lat: number; lon: number; arriveMin: number; stayMin: number };
export type Leg = { from: string; to: string; walkMin: number; distanceM: number };
export type Route = {
  variant: Variant; stops: Stop[]; legs: Leg[];
  walkMin: number; totalMin: number; chronological: boolean;
  title: { ja: string; en: string }; story: { ja: string; en: string };
  estimate: true; // 歩く時間は目安
};
export type WalkTime = (a: LatLon, b: LatLon) => { minutes: number; meters: number };

const SPEED_KMH: Record<Pace, number> = { slow: 3.2, normal: 4.0, fast: 4.8 };
const STAY_MIN: Record<Kind, number> = { castle: 60, museum: 50, onsen: 60, temple: 35, garden: 30, roadside: 30, shrine: 25, spot: 15 };
const STAY_FACTOR: Record<Pace, number> = { slow: 1.2, normal: 1.0, fast: 0.8 };
const DETOUR = 1.3; // 道は直線より遠回りになるので、その分を足す

export function haversineM(a: LatLon, b: LatLon): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function straightLineWalk(pace: Pace): WalkTime {
  return (a, b) => {
    const meters = haversineM(a, b) * DETOUR;
    return { meters, minutes: (meters / 1000 / SPEED_KMH[pace]) * 60 };
  };
}

function scoreOf(c: Candidate, req: RouteRequest, variant: Variant, maxPop: number): number {
  const fit = req.kinds && !req.kinds.includes(c.kind) ? 0.15 : 1;
  const pop = maxPop > 0 ? Math.log1p(c.popularity) / Math.log1p(maxPop) : 0;
  const history = req.historyBoost ? (c.founded != null || c.heritage ? 1 : 0.3) : 1;
  let base: number;
  if (variant === "hidden") base = 0.35 + 0.65 * (1 - pop);
  else if (req.avoidCrowds) base = 0.6 + 0.2 * pop;
  else base = 0.3 + 0.7 * pop;
  return fit * history * base;
}

function pathTime(start: LatLon, order: Candidate[], walk: WalkTime, stay: (c: Candidate) => number) {
  let t = 0, prev: LatLon = start;
  for (const c of order) { t += walk(prev, c).minutes + stay(c); prev = c; }
  return t;
}

/** 1つの案を作る */
export function buildRoute(cands: Candidate[], req: RouteRequest, variant: Variant, walk: WalkTime, penalty: Map<string, number> = new Map()): Route | null {
  const stayFactor = STAY_FACTOR[req.pace] * (variant === "relaxed" ? 1.5 : 1);
  const stay = (c: Candidate) => Math.round(STAY_MIN[c.kind] * stayFactor);
  // ゆったりコースは、途中で30分の休憩を取る前提で、使える時間を減らす
  // 始めの名所が決まっているとき（地域で選んだとき）は、そこを必ず1番目にして、残りをそこから組む
  const firstC = req.first ? cands.find((c) => c.id === req.first) : undefined;
  const origin: LatLon = firstC ?? req.start;
  const budget = req.minutes - (variant === "relaxed" && req.minutes >= 150 ? 30 : 0) - (firstC ? stay(firstC) + walk(req.start, firstC).minutes : 0);
  const maxPop = Math.max(0, ...cands.map((c) => c.popularity));
  const score = new Map(cands.map((c) => [c.id, scoreOf(c, req, variant, maxPop) * (penalty.get(c.id) ?? 1)]));
  // 計算を軽くするため、点数の高い60件までに絞る
  // テーマがあるときは、テーマに合うスポットだけを使う。足りなくても、関係のないスポットで埋めない
  const base = cands.filter((c) => (!req.kinds || req.kinds.includes(c.kind)) && (!req.tag || (c.tags ?? []).includes(req.tag)));
  const pool = [...base].filter((c) => c !== firstC && (score.get(c.id) ?? 0) > 0.05)
    .sort((a, b) => (score.get(b.id)! - score.get(a.id)!)).slice(0, 60);

  let order: Candidate[] = [];
  let total = 0;
  for (let guard = 0; guard < 200; guard++) {
    let best: { c: Candidate; pos: number; delta: number; ratio: number } | null = null;
    for (const c of pool) {
      if (order.includes(c)) continue;
      for (let pos = 0; pos <= order.length; pos++) {
        const prev: LatLon = pos === 0 ? origin : order[pos - 1];
        const next = order[pos];
        const delta = walk(prev, c).minutes + stay(c) + (next ? walk(c, next).minutes - walk(prev, next).minutes : 0);
        if (total + delta > budget) continue;
        const ratio = score.get(c.id)! / Math.max(delta, 1);
        if (!best || ratio > best.ratio) best = { c, pos, delta, ratio };
      }
    }
    if (!best) break;
    order.splice(best.pos, 0, best.c);
    order = twoOpt(origin, order, walk);
    total = pathTime(origin, order, walk, stay);
  }
  if (order.length === 0 && !firstC) return null;

  // 物語のある順番：時代順にしても時間が15%以内しか増えず、時間内に収まるなら時代順にする
  let chronological = false;
  if (order.length >= 3 && order.every((c) => c.founded != null)) {
    const chrono = [...order].sort((a, b) => a.founded! - b.founded!);
    const t = pathTime(origin, chrono, walk, stay);
    // 始めの名所が決まっているときは、それがいちばん古いときだけ「古い順」と言える
    const firstOk = !firstC || (firstC.founded != null && firstC.founded <= chrono[0].founded!);
    if (firstOk && t <= budget && t <= total * 1.15) { order = chrono; total = t; chronological = true; }
  }

  const stops: Stop[] = [];
  const legs: Leg[] = [];
  let clock = 0, walkMin = 0, prev: LatLon & { id?: string } = req.start;
  for (const c of firstC ? [firstC, ...order] : order) {
    const w = walk(prev, c);
    clock += w.minutes; walkMin += w.minutes;
    legs.push({ from: prev.id ?? "start", to: c.id, walkMin: Math.round(w.minutes), distanceM: Math.round(w.meters) });
    stops.push({ id: c.id, name_ja: c.name_ja, name_en: c.name_en, kind: c.kind, lat: c.lat, lon: c.lon, arriveMin: Math.round(clock), stayMin: stay(c) });
    clock += stay(c);
    prev = c;
  }
  const totalMin = Math.round(clock + (variant === "relaxed" && req.minutes >= 150 ? 30 : 0));
  return { variant, stops, legs, walkMin: Math.round(walkMin), totalMin, chronological, estimate: true, ...texts(variant, stops, totalMin, chronological, req.minutes >= 150) };
}

/** 2-opt：区間の順番を逆にして、時間が短くなれば採用する（終点は自由） */
export function twoOpt(start: LatLon, order: Candidate[], walk: WalkTime): Candidate[] {
  const len = (o: Candidate[]) => { let t = 0, p: LatLon = start; for (const c of o) { t += walk(p, c).minutes; p = c; } return t; };
  let best = [...order], bestLen = len(best), improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const cand = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)];
        const l = len(cand);
        if (l < bestLen - 1e-9) { best = cand; bestLen = l; improved = true; }
      }
    }
  }
  return best;
}

/** コース名と物語（① 土台：型にはめた文。AIの物語は後から差し替える） */
function texts(variant: Variant, stops: Stop[], totalMin: number, chronological: boolean, withBreak: boolean) {
  const title = {
    classic: { ja: "王道コース", en: "Classic route" },
    hidden: { ja: "穴場コース", en: "Hidden gems route" },
    relaxed: { ja: "ゆったりコース", en: "Relaxed route" },
  }[variant];
  const first = stops[0], last = stops[stops.length - 1];
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  const dJa = h ? `約${h}時間${m ? `${m}分` : ""}` : `約${m}分`;
  const dEn = h ? `about ${h}h${m ? ` ${m}min` : ""}` : `about ${m} min`;
  const one = stops.length === 1;
  const ja = [one ? `1か所・${dJa}。${first.name_ja}をたずねます。` : `${stops.length}か所・${dJa}。${first.name_ja}から${last.name_ja}へ歩きます。`];
  const en = [one ? `1 stop, ${dEn}. Visit ${first.name_en ?? first.name_ja}.` : `${stops.length} stops, ${dEn}. Walk from ${first.name_en ?? first.name_ja} to ${last.name_en ?? last.name_ja}.`];
  if (variant === "hidden") { ja.push("人の少ないスポットを中心に選びました。"); en.push("Focuses on quieter, lesser-known places."); }
  if (variant === "relaxed") { ja.push(`1か所に長めに滞在します。${withBreak ? "途中で30分の休憩を入れています。" : ""}`); en.push(`Longer stays at each stop.${withBreak ? " Includes a 30-minute break." : ""}`); }
  if (chronological) { ja.push("建てられた時代の古い順にめぐります。"); en.push("Visits the places in the order they were founded."); }
  return { title, story: { ja: ja.join(""), en: en.join(" ") } };
}

/** 3案を作る。案どうしが同じにならないよう、前の案で使ったスポットの点数を下げる */
export function planRoutes(cands: Candidate[], req: RouteRequest, walk: WalkTime = straightLineWalk(req.pace)): Route[] {
  const classic = buildRoute(cands, req, "classic", walk);
  const usedPenalty = (r: Route | null, factor: number) => new Map((r?.stops ?? []).map((s) => [s.id, factor]));
  const hidden = buildRoute(cands, req, "hidden", walk, usedPenalty(classic, 0));
  const relaxedPenalty = new Map([...usedPenalty(classic, 0.6), ...usedPenalty(hidden, 0.8)]);
  const relaxed = buildRoute(cands, req, "relaxed", walk, relaxedPenalty);
  return [classic, hidden, relaxed].filter((r): r is Route => r !== null);
}

/**
 * 事実（Wikidata）から決まるテーマ。名前は画面にも出すので、ここで日英を持つ。
 * 画面に出すかどうかは、地域にある数で決める（load.ts が数えて meta.json に書き、画面は4か所以上のものだけを出す）。
 */
export const TAG_THEMES = {
  era_heian: { ja: "平安時代までに建てられた場所", en: "Founded by the Heian period" },
  era_medieval: { ja: "鎌倉・室町時代に建てられた場所", en: "Founded in the Kamakura–Muromachi periods" },
  era_edo: { ja: "安土桃山・江戸時代に建てられた場所", en: "Founded in the Azuchi-Momoyama–Edo periods" },
  era_modern: { ja: "明治より後に建てられた場所", en: "Founded in the Meiji era or later" },
  kokuho: { ja: "国宝・重要文化財のある場所", en: "Places with National Treasures or Important Cultural Properties" },
  reijo: { ja: "霊場・札所めぐり", en: "Pilgrimage temples and shrines" },
  amida: { ja: "阿弥陀如来をまつるお寺", en: "Temples enshrining Amida Buddha" },
  anime: { ja: "アニメ・マンガの舞台", en: "Anime & manga settings" },
  game: { ja: "ゲームとつながる場所", en: "Places linked to video games" },
  film: { ja: "映画のロケ地", en: "Film locations" },
  drama: { ja: "テレビドラマのロケ地", en: "TV drama locations" },
  movie: { ja: "映画・ドラマの舞台", en: "Settings of films & dramas" },
  literature: { ja: "文学・物語の舞台", en: "Settings of literature & legends" },
  stage: { ja: "能・歌舞伎の舞台", en: "Settings of Noh & Kabuki plays" },
  sekai_isan: { ja: "世界遺産", en: "World Heritage sites" },
  meijo100: { ja: "日本100名城", en: "Japan's 100 Fine Castles" },
  meijo100_zoku: { ja: "続日本100名城", en: "Japan's 100 Fine Castles (sequel list)" },
  sakura100: { ja: "桜の名所（日本さくら名所100選）", en: "Cherry blossom spots (Japan's Top 100)" },
  rekishikoen100: { ja: "日本の歴史公園100選", en: "Japan's 100 Historic Parks" },
  meisui100: { ja: "名水百選の名水", en: "Japan's 100 Exquisite Waters" },
  indoor: { ja: "雨の日でも楽しめる場所（博物館・美術館）", en: "Rainy-day places (museums)" },
  onsen: { ja: "温泉・足湯", en: "Hot springs & foot baths" },
} as const;
/** 作品の種類（works.json の type） */
export const WORK_TYPES: string[] = ["anime", "game", "film", "drama", "movie", "literature", "stage"];
/** 作品ごとのテーマ（例："work:uchoten"）。作品の一覧は倉庫の事実から決まる */
export const isWorkTag = (s: string) => /^work:[a-z0-9-]{1,40}$/.test(s);
export type TagTheme = keyof typeof TAG_THEMES;
export const isTagTheme = (s: string): s is TagTheme => Object.hasOwn(TAG_THEMES, s);

const KOKUHO_QIDS = new Set(["Q1139795", "Q1188622"]); // 国宝、重要文化財
const SEKAI_ISAN_QIDS = new Set(["Q9259", "Q43113623"]); // 世界遺産、世界遺産の構成資産（暫定リストは入れない）
/** 屋根の下で見られる施設の種類（Wikidata の「種類」の名前）。外を歩くものは下の OUTDOOR で外す */
const INDOOR_TYPE = /博物館|美術館|記念館|資料館|科学館|水族館|文学館|ミュージアム|ギャラリー|プラネタリウム/;
const OUTDOOR_TYPE = /野外|民家園|動物園|植物園|公園|庭園|遺跡|史跡|跡|彫刻の森|村|牧場|パーク/;
const AMIDA = "阿弥陀如来";
/** スポットの事実から、当てはまるテーマを決める（AIは使わない） */
export function tagsOf(f: { founded: number | null; heritage: string[]; partOf: string[]; deity: string[]; works?: Array<{ type: string; key: string }>; kind?: string; types?: string[] }): string[] {
  const tags: string[] = [];
  // 作品の舞台（公式ページで確かめたものだけが倉庫にある）
  for (const w of f.works ?? []) {
    if (WORK_TYPES.includes(w.type) && !tags.includes(w.type)) tags.push(w.type);
    tags.push(`work:${w.key}`);
  }
  if (f.founded != null) {
    tags.push(f.founded < 1185 ? "era_heian" : f.founded < 1573 ? "era_medieval" : f.founded < 1868 ? "era_edo" : "era_modern");
  }
  if (f.heritage.some((q) => KOKUHO_QIDS.has(q))) tags.push("kokuho");
  if (f.partOf.some((l) => /霊場|札所|三十三|巡拝|順拝|二十五|七福神/.test(l))) tags.push("reijo");
  if (f.deity.includes(AMIDA)) tags.push("amida");
  if (f.heritage.some((q) => SEKAI_ISAN_QIDS.has(q))) tags.push("sekai_isan");
  // 名城は「一部である（P361）」の名前で決める。日本城郭協会の一覧を Wikidata がまとめたもの
  if (f.partOf.includes("日本100名城")) tags.push("meijo100");
  if (f.partOf.includes("続日本100名城")) tags.push("meijo100_zoku");
  // 季節・自然の一覧（Wikidata の「〜の一部」P361 で一覧に入っているものだけ）
  if (f.partOf.includes("日本さくら名所100選")) tags.push("sakura100");
  if (f.partOf.includes("日本の歴史公園100選")) tags.push("rekishikoen100");
  if (f.partOf.includes("名水百選") || f.partOf.includes("平成の名水百選")) tags.push("meisui100");
  // 雨の日：種類が博物館・美術館で、しかも事実の「種類」に屋内の施設の名前があり、外を歩くものの名前がないもの
  const types = f.types ?? [];
  if (f.kind === "onsen") tags.push("onsen");
  if (f.kind === "museum" && types.some((t) => INDOOR_TYPE.test(t)) && !types.some((t) => OUTDOOR_TYPE.test(t))) tags.push("indoor");
  return tags;
}

/** テーマの言葉から種類を決める（AIは使わない。キーワードで判定） */
export function parseTheme(theme: string): { kinds: Kind[] | null; historyBoost: boolean; unsupported: "anime" | "unknown" | null } {
  const t = theme.toLowerCase();
  const kinds = new Set<Kind>();
  if (/神社|神宮|じんじゃ|shrine|jinja/.test(t)) kinds.add("shrine");
  if (/寺|てら|仏|temple|buddh/.test(t)) kinds.add("temple");
  if (/城|しろ|castle/.test(t)) kinds.add("castle");
  if (/庭|garden/.test(t)) kinds.add("garden");
  if (/美術|博物|museum|art/.test(t)) kinds.add("museum");
  const historyBoost = /歴史|史跡|文化財|世界遺産|history|historic|heritage/.test(t);
  let unsupported: "anime" | "unknown" | null = /アニメ|聖地|anime|manga|漫画/.test(t) ? "anime" : null;
  // 何か入力されたのに、どのテーマにも当てはまらなかった
  if (!unsupported && t.trim() && !kinds.size && !historyBoost) unsupported = "unknown";
  return { kinds: kinds.size ? [...kinds] : null, historyBoost, unsupported };
}
