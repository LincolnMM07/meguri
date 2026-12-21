// ルートの時間の計算と説明文（画面には触らない。テストできるように分けた）
import * as api from "./api";
import { getLang } from "./i18n";

export function timeLabel(m: number) { return getLang() === "en" ? `${m / 60}h` : `${m / 60}時間`; }

export const fmtMin = (m: number) => {
  const h = Math.floor(m / 60), mm = m % 60;
  if (getLang() === "en") return h ? `${h}h${mm ? ` ${mm}m` : ""}` : `${mm} min`;
  return h ? `${h}時間${mm ? `${mm}分` : ""}` : `${mm}分`;
};

/** 案の説明文（サーバーの texts と同じ書き方。「＋追加」で名所が変わったときに作り直す） */
export function storyOf(r: api.Route): api.Bilingual {
  const first = r.stops[0], last = r.stops[r.stops.length - 1];
  const h = Math.floor(r.totalMin / 60), m = r.totalMin % 60;
  const dJa = h ? `約${h}時間${m ? `${m}分` : ""}` : `約${m}分`;
  const dEn = h ? `about ${h}h${m ? ` ${m}min` : ""}` : `about ${m} min`;
  const ja = [r.stops.length === 1 ? `1か所・${dJa}。${first.name_ja}をたずねます。` : `${r.stops.length}か所・${dJa}。${first.name_ja}から${last.name_ja}へ歩きます。`];
  const en = [r.stops.length === 1 ? `1 stop, ${dEn}. Visit ${first.name_en ?? first.name_ja}.` : `${r.stops.length} stops, ${dEn}. Walk from ${first.name_en ?? first.name_ja} to ${last.name_en ?? last.name_ja}.`];
  if (r.variant === "hidden") { ja.push("人の少ない名所を中心に選びました。"); en.push("Focuses on quieter, lesser-known places."); }
  if (r.variant === "relaxed") { ja.push(`1か所に長めに滞在します。${r.breakMin ? "途中で30分の休憩を入れています。" : ""}`); en.push(`Longer stays at each stop.${r.breakMin ? " Includes a 30-minute break." : ""}`); }
  return { ja: ja.join(""), en: en.join(" ") };
}

/** 「直線 × 1.3」の歩く道のり（m）。サーバーの目安と同じ */
export function walkM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * 1.3;
}

/**
 * 名所の並びが変わったルートを、新しいルートとして作り直す（歩く時間・到着の目安・合計・説明文）。
 * start＝出発地点、pace＝歩く速さ（画面の状態は受け取るだけで、ここでは触らない）
 * 前のルートにもあった区間（同じ2か所のあいだ）は、前の道のり（道のりの表や、道に沿った道順で出したもの）をそのまま使う。
 * 新しくできた区間だけを「直線 × 1.3」の目安で出す
 */
export function retime(r: api.Route, stops: api.Stop[], start: { lat: number; lon: number }, pace: string): api.Route {
  const kmh = { slow: 3.2, normal: 4.0, fast: 4.8 }[pace as "slow" | "normal" | "fast"] ?? 4.0;
  const known = new Map<string, number>();
  for (const l of r.legs) {
    known.set(`${l.from}|${l.to}`, l.distanceM);
    // 名所どうしは、向きが逆でも同じ道のり（出発地点からの区間は、向きを変えない）
    if (l.from !== "start") known.set(`${l.to}|${l.from}`, l.distanceM);
  }
  const legs: api.Leg[] = [];
  const out = stops.map((x) => ({ ...x }));
  let clock = 0, walkSum = 0, prev: { lat: number; lon: number; id?: string } = start;
  for (const s of out) {
    const m = known.get(`${prev.id ?? "start"}|${s.id}`) ?? walkM(prev, s), w = (m / 1000 / kmh) * 60;
    clock += w; walkSum += w;
    legs.push({ from: prev.id ?? "start", to: s.id, walkMin: Math.round(w), distanceM: Math.round(m) });
    s.arriveMin = Math.round(clock);
    clock += s.stayMin;
    prev = s;
  }
  const nr: api.Route = { ...r, stops: out, legs, walkMin: Math.round(walkSum), totalMin: Math.round(clock + r.breakMin) };
  nr.story = storyOf(nr);
  return nr;
}

/**
 * 道順が取れたあとに、説明文の後ろに付ける一言。over＝選んだ時間より何分長いか、shift＝道のりで計算し直して何分増えたか。
 * ルートは、作るときに選んだ時間の1割まで長くしてよい決まりなので、長い分をすべて「道のりのせい」とは書かない
 */
export function overNote(over: number, shift: number): api.Bilingual | null {
  if (over <= 0) return null;
  const road = shift > 0;
  return {
    ja: `選んだ時間より約${over}分長いルートです${road ? `（実際の道のりで計算すると、目安より約${shift}分長くなりました）` : ""}。`,
    en: `This route is about ${over} min longer than the time you chose${road ? ` (on actual roads it takes about ${shift} min more than the estimate)` : ""}.`,
  };
}

type Pt = { lat: number; lon: number };
/**
 * 「＋追加」で名所を入れる位置（0＝出発地点のすぐ後）。歩く道のりがいちばん増えない所を選ぶ。
 * fixedFirst（始めの名所が決まっている）のときは、1番目の前には入れない
 */
export function insertPos(start: Pt, stops: Pt[], added: Pt, fixedFirst: boolean): number {
  const pts = [start, ...stops];
  let best = { pos: stops.length, extra: Infinity };
  for (let pos = fixedFirst ? 1 : 0; pos <= stops.length; pos++) {
    const prev = pts[pos], next = stops[pos];
    const extra = walkM(prev, added) + (next ? walkM(added, next) - walkM(prev, next) : 0);
    if (extra < best.extra) best = { pos, extra };
  }
  return best.pos;
}

/** 「もっと見る」で読んだ名所を、今の一覧に足す。同じ名所は2回入れず、出発地点から近い順に並べ直す */
export function mergeNearby<T extends { id: string; distanceM: number }>(have: T[], more: T[]): T[] {
  const ids = new Set(have.map((n) => n.id));
  return [...have, ...more.filter((n) => !ids.has(n.id))].sort((a, b) => a.distanceM - b.distanceM);
}

/**
 * ① の「地名・駅・名所で探す」の候補。最初はめぐりの名所3件と地名4件（hits）、「もっと見る」で全部（all）。
 * best＝候補を選ばずにルートを作るときの1件：名前がぴったり合うもの → 地名の1番目 → めぐりの名所の1番目
 */
/** 駅の名前の比べ方：大文字・小文字、全角・半角、かっこの中（路線の名前）、「駅」「Station」、空白は見ない */
const stationKey = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/\(.*?\)/g, "").replace(/駅|station/g, "").replace(/[\s\-・'’]/g, "");

/**
 * 出発に使える駅（meta.json の starts）のうち、書いた言葉と名前が合うもの。日本語・英語のどちらで書いても合う。
 * 地名の検索（OpenStreetMap）では、英語の「Kyoto Station」で同じ名前のバス停が先に出るため、駅をいちばん上に出すのに使う
 */
export function matchStarts(starts: api.Meta["starts"], q: string, lang: "ja" | "en") {
  const k = stationKey(q);
  if (!k) return [];
  return starts
    .filter((s) => stationKey(s.ja) === k || stationKey(s.en) === k)
    .map((s) => ({
      name: lang === "en" ? s.en : s.ja, detail: lang === "en" ? `Station · ${s.group_en}` : `駅・${s.group_ja}`,
      lat: s.lat, lon: s.lon, icon: "🚉", bi: { ja: s.ja, en: s.en } as api.Bilingual,
    }));
}

export function composeHits<T extends { name: string }>(mine: T[], geo: T[], q: string) {
  const all = [...mine, ...geo];
  const hits = [...mine.slice(0, 3), ...geo.slice(0, 4)];
  const best = all.find((x) => x.name === q) ?? (geo.length ? all[mine.length] : all[0]);
  return { hits, all, best };
}
