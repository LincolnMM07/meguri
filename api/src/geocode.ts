// 住所・地名の検索の結果を、画面に出せる形にする（Nominatim の答えから）。画面には触らない。
// 同じ名前の場所が並んでも区別できるように、種類と住所の要る部分を残し、同じ表示になったものは1つにまとめる。

/** Nominatim（jsonv2）の答えのうち、使う部分 */
export type GeoRow = { display_name: string; name?: string; lat: string; lon: string; category?: string; type?: string };
/** detail＝日本語の画面の説明、detail_en＝英語の画面の説明（種類だけ英語。住所は日本語のまま） */
export type GeoResult = { name: string; detail: string; detail_en: string; lat: number; lon: number; icon: string };

/** 種類の言葉（type を優先し、なければ category）。画面では、住所の前に「駅・」のように付ける */
const KIND_BY_TYPE: Record<string, string> = {
  station: "駅", halt: "駅", tram_stop: "電停", stop: "バス停", bus_stop: "バス停",
  mall: "商業施設", shopping: "商店街", supermarket: "スーパー",
  city: "市", town: "町", village: "村", suburb: "地区", neighbourhood: "地区", quarter: "地区",
  castle: "城", temple: "寺", shrine: "神社", museum: "博物館・美術館", park: "公園", hotel: "宿",
};
const KIND_BY_CATEGORY: Record<string, string> = {
  railway: "駅", highway: "道", shop: "店", tourism: "観光", amenity: "施設", building: "建物", natural: "自然", place: "地名", boundary: "行政区",
};
export function geoKind(x: Pick<GeoRow, "category" | "type">): string {
  return KIND_BY_TYPE[x.type ?? ""] ?? KIND_BY_CATEGORY[x.category ?? ""] ?? "";
}

/** 種類ごとの絵（画面で名前の前に出す）。分からないものは📍 */
const ICON_BY_KIND: Record<string, string> = {
  "駅": "🚉", "電停": "🚋", "バス停": "🚌", "道": "🛣️", "商業施設": "🛍️", "商店街": "🛍️", "スーパー": "🛒", "店": "🏪",
  "城": "🏯", "寺": "🛕", "神社": "⛩️", "博物館・美術館": "🏛️", "公園": "🌳", "宿": "🛏️", "自然": "⛰️", "建物": "🏢",
  "市": "🏘️", "町": "🏘️", "村": "🏘️", "地区": "🏘️", "地名": "🏘️", "行政区": "🗾", "観光": "📷", "施設": "🏫",
};
/** 種類の言葉の英語（英語の画面で使う） */
const KIND_EN: Record<string, string> = {
  "駅": "Station", "電停": "Tram stop", "バス停": "Bus stop", "道": "Road", "商業施設": "Shopping center", "商店街": "Shopping street",
  "スーパー": "Supermarket", "店": "Shop", "城": "Castle", "寺": "Temple", "神社": "Shrine", "博物館・美術館": "Museum", "公園": "Park",
  "宿": "Hotel", "自然": "Nature", "建物": "Building", "市": "City", "町": "Town", "村": "Village", "地区": "District", "地名": "Place",
  "行政区": "Area", "観光": "Sight", "施設": "Facility",
};
export function geoIcon(kind: string): string {
  return ICON_BY_KIND[kind] ?? "📍";
}

/** 住所の部分（「日本」と郵便番号は出さない）。名前と同じ最初の部分は、名前の方に任せて外す */
function addressParts(x: GeoRow, name: string): string[] {
  const parts = x.display_name.split(",").map((p) => p.trim()).filter(Boolean);
  const rest = parts[0] === name ? parts.slice(1) : parts;
  const clean = rest.filter((p) => p !== "日本" && !/^〒?\d{3}-?\d{4}$/.test(p));
  // 長いときは、いちばん細かい所と、いちばん大きい所（都道府県など）を残す
  return clean.length > 4 ? [clean[0], ...clean.slice(-3)] : clean;
}

/** Nominatim の答えを、画面の候補にする。同じ名前で同じ表示（種類・住所）のものは1つにまとめる */
export function shapeGeo(rows: GeoRow[]): GeoResult[] {
  const seen = new Set<string>();
  const out: GeoResult[] = [];
  for (const x of rows) {
    const name = x.name || x.display_name.split(",")[0].trim();
    const kind = geoKind(x);
    const addr = addressParts(x, name).join(", ");
    const icon = geoIcon(kind);
    const detail = (kind ? `${kind}・` : "") + addr;
    const kindEn = KIND_EN[kind] ?? "";
    const detailEn = kindEn && addr ? `${kindEn} · ${addr}` : kindEn || addr;
    const key = `${name}|${detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, detail: detail.slice(0, 80), detail_en: detailEn.slice(0, 80), lat: Number(x.lat), lon: Number(x.lon), icon });
  }
  return out;
}
