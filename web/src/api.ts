// API とのやりとり。見るだけのデータ（spots.geojson）は API を通さず、置いてあるファイルを読む
/** url は、公式ページが出典の事実（作品の舞台など）のときだけ入る */
export type Fact = { prop: string; ja: string | null; en: string | null; ref: boolean; url?: string | null; key?: string | null };
export type SpotProps = {
  id: string; name_ja: string; name_en: string | null; kind: string; popularity: number;
  jawiki: string; enwiki: string | null; wikidata: string;
  text_ja: string | null; text_en: string | null; facts: Fact[];
};
export type Stop = { id: string; name_ja: string; name_en: string | null; kind: string; lat: number; lon: number; arriveMin: number; stayMin: number };
export type Leg = { from: string; to: string; walkMin: number; distanceM: number };
export type Route = {
  variant: "classic" | "hidden" | "relaxed"; stops: Stop[]; legs: Leg[]; walkMin: number; totalMin: number;
  chronological: boolean; title: { ja: string; en: string }; story: { ja: string; en: string };
};
export type Bilingual = { ja: string; en: string };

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

export const loadSpots = () => fetch("/data/spots.geojson").then(json<GeoJSON.FeatureCollection<GeoJSON.Point, SpotProps>>);
export const search = (q: string) =>
  fetch(`/api/search?${new URLSearchParams({ q })}`).then(json<{ results: Array<{ id: string; name_ja: string; name_en: string | null; kind: string; lat: number; lon: number }> }>);
export const planRoutes = (body: { lat: number; lon: number; minutes: number; pace: string; theme: string; avoidCrowds: boolean; startPlaceId?: string | null }) =>
  post<{ routes: Route[]; notice: Bilingual | null; estimate: Bilingual | null; outOfArea?: { nearestKm: number }; error?: string }>("/routes", body);
export const checkin = (body: { deviceId: string; placeId: string; lat: number; lon: number }) =>
  post<{ ok: boolean; distanceM: number; radiusM: number; already?: boolean; error?: string }>("/checkin", body);
export const stamps = (deviceId: string) =>
  fetch(`/api/stamps?${new URLSearchParams({ deviceId })}`).then(json<{ stamps: Array<{ place_id: string; name_ja: string; name_en: string | null; created_at: string }> }>);
export const report = (body: { placeId: string; lang: string; reason: string }) => post<{ ok: boolean }>("/reports", body);
export const hidden = () => fetch("/api/hidden").then(json<{ hidden: Array<{ place_id: string; lang: string }> }>);

/** 端末ごとの ID（ログインは後で。今はこれでスタンプを記録する） */
export function deviceId(): string {
  let id = localStorage.getItem("meguri.device");
  if (!id) { id = crypto.randomUUID(); localStorage.setItem("meguri.device", id); }
  return id;
}
