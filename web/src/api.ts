// API とのやりとり。見るだけのデータ（data/ の区画ごとの JSON）は API を通さず、置いてあるファイルを読む
/** url は、公式ページが出典の事実（作品の舞台など）のときだけ入る */
export type Fact = { prop: string; ja: string | null; en: string | null; ref: boolean; url?: string | null; key?: string | null };
export type SpotProps = {
  id: string; name_ja: string; name_en: string | null; kind: string; popularity: number;
  jawiki: string; enwiki: string | null; wikidata: string;
  text_ja: string | null; text_en: string | null; facts: Fact[];
  /** 写真（Wikimedia Commons。作者とライセンスを必ず出す） */
  image?: { thumb: string; page: string; artist: string; license: string; licenseUrl: string | null };
  /** 公式サイト（Wikidata か OSM） */
  website?: string;
  /** Wikipedia の記事の冒頭の文（CC BY-SA） */
  wp_ja?: string; wp_en?: string;
  /** OSM の営業時間・料金（yes/no）・確かめた日 */
  hours?: string; fee?: string; checked?: string;
};
export type Stop = { id: string; name_ja: string; name_en: string | null; kind: string; lat: number; lon: number; arriveMin: number; stayMin: number };
export type Leg = { from: string; to: string; walkMin: number; distanceM: number };
export type Route = {
  variant: "classic" | "hidden" | "relaxed"; stops: Stop[]; legs: Leg[]; walkMin: number; totalMin: number;
  chronological: boolean; title: { ja: string; en: string }; story: { ja: string; en: string };
  /** ゆったりコースの休憩（分）と、滞在時間の倍率（「＋追加」で時間を計算し直すときに使う） */
  breakMin: number; stayFactor: number;
};
/** ルートに入らなかった近くの名所（出発地点から近い順）。known＝そのあたりでよく知られている半分 */
export type Nearby = { id: string; name_ja: string; name_en: string | null; kind: string; lat: number; lon: number; distanceM: number; known: boolean; stayMin: number };
export type Bilingual = { ja: string; en: string };
/** 道に沿った歩く道順：線と、区間ごとの道のりのメートル */
export type Walk = { path: [number, number][]; legs: number[]; error?: string };
export const walk = (pts: Array<[number, number]>) =>
  fetch(`/api/walk?${new URLSearchParams({ pts: pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";") })}`).then(json<Walk>);

async function json<T>(res: Response): Promise<T> {
  if (!res.ok && res.status >= 500) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}
/** 送る中身の SHA-256（AWS では CloudFront → Lambda の署名に必要。手元の開発では使われないだけ） */
async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function post<T>(path: string, body: unknown): Promise<T> {
  const text = JSON.stringify(body);
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-amz-content-sha256": await sha256Hex(text) },
    body: text,
  });
  return json<T>(res);
}

/** 最初に読む小さなファイル：地域・出発地点・テーマごとの数・区画の一覧（ingest/src/load.ts が書き出す） */
export type Meta = {
  version: string; cell: number; total: number;
  areas: Array<{ id: string; ja: string; en: string; box: { south: number; west: number; north: number; east: number } }>;
  starts: Array<{ key: string; ja: string; en: string; group_ja: string; group_en: string; lat: number; lon: number }>;
  kinds: Record<string, number>;
  tags: Record<string, number>;
  works: Array<{ key: string; type: string; ja: string; en: string | null; n: number }>;
  lists?: Record<string, string[]>; // スタンプで数える一覧（100名城など）。地図にある名所の ID
  cells: Record<string, number>;
};
// meta.json は毎回最新を確かめる。ほかのファイルは version つきの URL にして、ブラウザのキャッシュを使う
export const loadMeta = () => fetch("/data/meta.json", { cache: "no-cache" }).then(json<Meta>);
export const loadCell = (key: string, v: string) => fetch(`/data/cells/${key}.json?v=${v}`).then(json<GeoJSON.FeatureCollection<GeoJSON.Point, SpotProps>>);
export const search = (q: string) =>
  fetch(`/api/search?${new URLSearchParams({ q })}`).then(json<{ results: Array<{ id: string; name_ja: string; name_en: string | null; kind: string; pref_ja: string | null; pref_en: string | null; lat: number; lon: number }> }>);
export const geocode = (q: string) =>
  fetch(`/api/geocode?${new URLSearchParams({ q })}`).then(json<{ results: Array<{ name: string; detail: string; detail_en?: string; lat: number; lon: number; icon?: string }>; error?: string }>);
export const planRoutes = (body: { lat: number; lon: number; minutes: number; pace: string; theme: string; work?: string; avoidCrowds: boolean; startPlaceId?: string | null; startAt?: "spot"; firstPlaceId?: string | null; nearbyWide?: boolean }) =>
  post<{
    routes: Route[]; notice: Bilingual | null; estimate: Bilingual | null; outOfArea?: { nearestKm: number }; error?: string;
    nearby?: Nearby[];
    /** 歩ける範囲にないときの、近い順の場所 */
    suggest?: Suggest[];
    /** 作品の場所から始めるために、出発地点を変えたとき */
    startUsed?: { id: string; name_ja: string; name_en: string | null; lat: number; lon: number } | null;
  }>("/routes", body);
export type Suggest = { id: string; name_ja: string; name_en: string | null; lat: number; lon: number; km: number | null };
/** ルートの近くの駅・バス停（名所にいちばん近い順。m＝いちばん近い名所までの距離） */
export type StopNear = { kind: "station" | "bus"; name: string; name_en: string | null; lat: number; lon: number; m: number };
export const stopsNear = (pts: Array<[number, number]>) =>
  fetch(`/api/stops-near?${new URLSearchParams({ pts: pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";") })}`).then(json<{ stops: StopNear[] }>);
/** ルートの近くのカフェ・レストラン（m＝いちばん近い名所までの距離） */
export type FoodNear = { id: string; kind: "cafe" | "restaurant"; name: string; name_en: string | null; cuisine: string | null; lat: number; lon: number; m: number };
export const foodNear = (pts: Array<[number, number]>) =>
  fetch(`/api/food-near?${new URLSearchParams({ pts: pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";") })}`).then(json<{ food: FoodNear[] }>);
export const themeTop = (theme: string) =>
  fetch(`/api/theme-top?${new URLSearchParams({ theme })}`).then(json<{ results: Array<{ id: string; name_ja: string; name_en: string | null; kind: string; lat: number; lon: number }> }>);
export const checkin = (body: { deviceId: string; placeId: string; lat: number; lon: number }) =>
  post<{ ok: boolean; distanceM: number; radiusM: number; already?: boolean; error?: string }>("/checkin", body);
export const stamps = (deviceId: string) =>
  fetch(`/api/stamps?${new URLSearchParams({ deviceId })}`).then(json<{ stamps: Array<{ place_id: string; name_ja: string; name_en: string | null; created_at: string; lat: number; lon: number }> }>);
export const report = (body: { placeId: string; lang: string; reason: string }) => post<{ ok: boolean }>("/reports", body);
export const hidden = () => fetch("/api/hidden").then(json<{ hidden: Array<{ place_id: string; lang: string }> }>);

// ---- ユーザーが登録した聖地 ----
export type UserSpot = { id: number; source: "user" | "wikidata"; place_qid: string | null; work_key: string; work_name: string; name: string; episode: string | null; lat: number; lon: number; created_at: string; mine: boolean; here: number; my_vote: "here" | "not" | null };
export type SeichiWork = { k: string; ja: string; y: string; a?: string[] };
export const seichiWorks = () => fetch("/api/seichi-works").then(json<{ works: SeichiWork[] }>);
export const userSpots = (bbox: number[], deviceId: string) =>
  fetch(`/api/user-spots?${new URLSearchParams({ bbox: bbox.map((x) => x.toFixed(5)).join(","), deviceId })}`).then(json<{ spots: UserSpot[] }>);
export const addUserSpot = (body: { deviceId: string; workKey: string; name: string; episode?: string; lat: number; lon: number }) =>
  post<{ ok?: boolean; id?: number; already?: number; error?: string }>("/user-spots", body);
export const voteUserSpot = (id: number, body: { deviceId: string; vote: "here" | "not"; lat: number; lon: number }) =>
  post<{ ok?: boolean; already?: boolean; hidden?: boolean; distanceM?: number; radiusM?: number; error?: string }>(`/user-spots/${id}/vote`, body);
export const reportUserSpot = (id: number, reason: string) => post<{ ok: boolean }>(`/user-spots/${id}/report`, { reason });

/** 端末ごとの ID（ログインは後で。今はこれでスタンプを記録する） */
export function deviceId(): string {
  let id = localStorage.getItem("meguri.device");
  if (!id) { id = crypto.randomUUID(); localStorage.setItem("meguri.device", id); }
  return id;
}
