/**
 * ルート3案の計算（AIは使わない）。
 *
 * 使う人が「なぜこの順番か」を分かるように、決め方を簡単にしている：
 *   1. テーマに合う名所を、よく知られている順（人気＝Wikipedia で読まれた回数）に並べ、上の半分と下の半分に分ける
 *      王道＝上の半分／穴場＝下の半分（王道と同じ名所は使わない。下の半分で時間が余ったら、王道で使わなかった上の半分で埋める）
 *      ／ゆったり＝王道と同じ名所を、長めの滞在でめぐる
 *   2. めぐる順は「今いる所から、いちばん近い名所へ」。時間に収まらないときは、次に近い名所を見る
 *   3. ルートに入らなかった近くの名所は、画面の下に近い順で出し、使う人が「＋追加」で入れられる（nearbyList）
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
  breakMin: number;    // ゆったりコースの休憩（分）。「＋追加」で時間を計算し直すときに使う
  stayFactor: number;  // 滞在時間の倍率（歩く速さ・ゆったり）。「＋追加」した名所の滞在時間に使う
  title: { ja: string; en: string }; story: { ja: string; en: string };
  estimate: true; // 歩く時間は目安
};
export type WalkTime = (a: LatLon & { id?: string }, b: LatLon & { id?: string }) => { minutes: number; meters: number };

export const SPEED_KMH: Record<Pace, number> = { slow: 3.2, normal: 4.0, fast: 4.8 };
/** 指定の時間を、どこまで超えてよいか（1割まで） */
export const OVERRUN = 1.1;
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

/** テーマに合う名所（種類・事実のタグ）。「歴史」のテーマでは、年か文化財の事実があるものを使う（3か所以上あるとき） */
export function themePool(cands: Candidate[], req: RouteRequest): Candidate[] {
  const base = cands.filter((c) => (!req.kinds || req.kinds.includes(c.kind)) && (!req.tag || (c.tags ?? []).includes(req.tag)));
  if (!req.historyBoost) return base;
  const hist = base.filter((c) => c.founded != null || c.heritage);
  return hist.length >= 3 ? hist : base;
}

/** よく知られている順に並べて、上の半分（known）と下の半分（quiet）に分ける。同じ人気なら ID の順（毎回同じ結果にする） */
export function splitByFame(pool: Candidate[]) {
  const sorted = [...pool].sort((a, b) => b.popularity - a.popularity || a.id.localeCompare(b.id));
  const half = Math.ceil(sorted.length / 2);
  return { known: sorted.slice(0, half), quiet: sorted.slice(half), knownIds: new Set(sorted.slice(0, half).map((c) => c.id)) };
}

/** 合う名所がこれより少ないとき（作品の舞台など）は、王道・ゆったりで全部を使う。半分に分けると1〜2か所のルートになってしまうため */
export const SMALL_POOL = 6;

/**
 * 案ごとに使う名所を、使う順の段に分けて返す。前の段を使い切っても時間が残ったら、次の段から足す。
 * 混雑を避けるときは、王道・ゆったりから、いちばん知られている 1/4 を外す。
 * 穴場は、あまり知られていない半分を先に使い、それでも時間が残ったら、よく知られている半分で埋める
 * （合う名所が少ない所で、穴場だけ時間が大きく余るのを防ぐ。王道と同じ名所は、buildRoute の exclude で外れる）
 */
function poolFor(cands: Candidate[], req: RouteRequest, variant: Variant): Candidate[][] {
  const pool = themePool(cands, req);
  const { known, quiet } = splitByFame(pool);
  // 混雑を避けるときは、埋めるほうでも、いちばん知られている 1/4 は使わない
  if (variant === "hidden") return [quiet, req.avoidCrowds ? known.slice(Math.floor(known.length / 2)) : known];
  if (pool.length < SMALL_POOL) return [pool];
  return [req.avoidCrowds ? known.slice(Math.floor(known.length / 2)).concat(quiet.slice(0, Math.floor(known.length / 2))) : known];
}

/** ゆったりコースの滞在は、ゆったりの倍率だけを使う（歩くペースの倍率と重ねると、1か所で時間を使い切るため） */
const RELAXED_STAY = 1.5;
export const stayFactorOf = (pace: Pace, variant: Variant) => (variant === "relaxed" ? RELAXED_STAY : STAY_FACTOR[pace]);
export const stayMinOf = (kind: Kind, factor: number) => Math.round(STAY_MIN[kind] * factor);

/** 1つの案を作る。exclude の名所は使わない（穴場で、王道と同じ名所を使わないため） */
export function buildRoute(cands: Candidate[], req: RouteRequest, variant: Variant, walk: WalkTime, exclude: Set<string> = new Set()): Route | null {
  const stayFactor = stayFactorOf(req.pace, variant);
  const stay = (c: Candidate) => stayMinOf(c.kind, stayFactor);
  // ゆったりコースは、途中で30分の休憩を取る前提で、使える時間を減らす
  const breakMin = variant === "relaxed" && req.minutes >= 150 ? 30 : 0;
  // 始めの名所が決まっているとき（一覧から選んだとき）は、そこを必ず1番目にして、残りをそこから組む
  const firstC = req.first ? cands.find((c) => c.id === req.first) : undefined;
  const origin: LatLon = firstC ?? req.start;
  // 指定の時間の1割までは、はみ出してもよい（最初の名所の滞在が長くて、次が1〜2分の差で入らないのを防ぐ）
  const budget = req.minutes * OVERRUN - breakMin - (firstC ? stay(firstC) + walk(req.start, firstC).minutes : 0);
  const tiers = poolFor(cands, req, variant).map((t) => t.filter((c) => c !== firstC && !exclude.has(c.id)));

  // 近い順：今いる所から、いちばん近い名所へ行く。時間に収まらなければ、次に近い名所を見る。
  // 段が分かれているとき（穴場）は、前の段で入る名所がなくなってから、次の段を見る
  const order: Candidate[] = [];
  let here: LatLon = origin, used = 0;
  for (const left of tiers) {
    for (;;) {
      left.sort((a, b) => walk(here, a).minutes - walk(here, b).minutes);
      const i = left.findIndex((c) => used + walk(here, c).minutes + stay(c) <= budget);
      if (i < 0) break;
      const [c] = left.splice(i, 1);
      used += walk(here, c).minutes + stay(c);
      order.push(c);
      here = c;
    }
  }
  if (order.length === 0 && !firstC) return null;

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
  const totalMin = Math.round(clock + breakMin);
  return { variant, stops, legs, walkMin: Math.round(walkMin), totalMin, breakMin, stayFactor, chronological: false, estimate: true, ...texts(variant, stops, totalMin, false, breakMin > 0) };
}

/**
 * ルートに入らなかった名所を「＋追加」で選べるように、テーマに合う近くの名所を、出発地点から近い順に出す。
 * known＝そのあたりで、よく知られている半分に入るもの（画面で印を付ける）
 */
export function nearbyList(cands: Candidate[], req: RouteRequest, limit = 40) {
  const pool = themePool(cands, req);
  const { knownIds } = splitByFame(pool);
  return pool
    .map((c) => ({ c, m: haversineM(req.start, c) }))
    .sort((a, b) => a.m - b.m).slice(0, limit)
    .map(({ c, m }) => ({ id: c.id, name_ja: c.name_ja, name_en: c.name_en, kind: c.kind, lat: c.lat, lon: c.lon, distanceM: Math.round(m), known: knownIds.has(c.id), stayMin: stayMinOf(c.kind, STAY_FACTOR[req.pace]) }));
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
  if (variant === "hidden") { ja.push("人の少ない名所を中心に選びました。"); en.push("Focuses on quieter, lesser-known places."); }
  if (variant === "relaxed") { ja.push(`1か所に長めに滞在します。${withBreak ? "途中で30分の休憩を入れています。" : ""}`); en.push(`Longer stays at each stop.${withBreak ? " Includes a 30-minute break." : ""}`); }
  if (chronological) { ja.push("建てられた時代の古い順にめぐります。"); en.push("Visits the places in the order they were founded."); }
  return { title, story: { ja: ja.join(""), en: en.join(" ") } };
}

/** 3案を作る */
export function planRoutes(cands: Candidate[], req: RouteRequest, walk: WalkTime = straightLineWalk(req.pace)): Route[] {
  const classic = buildRoute(cands, req, "classic", walk);
  // 穴場は、王道と同じ名所を使わない（始めの名所は除く）
  const hidden = buildRoute(cands, req, "hidden", walk, new Set((classic?.stops ?? []).map((s) => s.id).filter((id) => id !== req.first)));
  const relaxed = buildRoute(cands, req, "relaxed", walk);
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
