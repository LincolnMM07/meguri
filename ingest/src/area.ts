/**
 * 仕入れる地域。都道府県ごとに1つ。広げるときは、ここに足して ACTIVE_AREAS に入れるだけ。
 *
 * - iso：都道府県のコード（OpenStreetMap の境界 "ISO3166-2" で、県の外のものを除くのに使う）
 * - box：県がすっぽり入る四角。これを tile 度ごとの小さな四角に分けて、1つずつ間をあけて問い合わせる
 * - starts：ルートの出発地点の候補（駅）。座標は書かない。仕入れのときに Wikidata の駅の項目（座標つき）から取る
 *   （記憶で座標を書くと、間違いが入るため）。取った項目の日本語名が wikidataLabel と違えば、仕入れを止める
 */
export type StartPreset = {
  key: string;
  /** 画面に出す名前 */
  ja: string; en: string;
  /** まとまり（画面で、近い地域ごとに並べる） */
  group_ja: string; group_en: string;
  /** 駅の Wikidata の ID と、その日本語名（取り違えを防ぐための確かめ用） */
  wikidata: string; wikidataLabel: string;
};
export type Area = {
  name_ja: string; name_en: string;
  iso: string;
  box: { south: number; west: number; north: number; east: number };
  tile: number;
  starts: readonly StartPreset[];
};

const st = (key: string, ja: string, en: string, wikidata: string, group_ja: string, group_en: string): StartPreset =>
  ({ key, ja, en, group_ja, group_en, wikidata, wikidataLabel: ja.replace(/（.*）$/, "") });

export const AREAS = {
  kyoto: {
    name_ja: "京都府", name_en: "Kyoto Prefecture",
    iso: "JP-26",
    box: { south: 34.70, west: 134.85, north: 35.80, east: 136.06 },
    tile: 0.2,
    starts: [
      st("kyoto", "京都駅", "Kyoto Station", "Q801046", "京都市の中心", "Central Kyoto"),
      st("gionshijo", "祇園四条駅（京阪）", "Gion-Shijo Station (Keihan)", "Q2153263", "京都市の中心", "Central Kyoto"),
      st("kiyomizugojo", "清水五条駅（京阪）", "Kiyomizu-Gojo Station (Keihan)", "Q1111248", "京都市の中心", "Central Kyoto"),
      st("demachiyanagi", "出町柳駅", "Demachiyanagi Station", "Q2256123", "京都市の北", "Northern Kyoto City"),
      st("kitaoji", "北大路駅", "Kitaoji Station", "Q2176324", "京都市の北", "Northern Kyoto City"),
      st("saga_arashiyama", "嵯峨嵐山駅", "Saga-Arashiyama Station", "Q1044127", "嵐山・嵯峨野", "Arashiyama & Sagano"),
      st("inari", "稲荷駅（JR）", "Inari Station (JR)", "Q510674", "伏見", "Fushimi"),
      st("chushojima", "中書島駅", "Chushojima Station", "Q2093385", "伏見", "Fushimi"),
      st("uji", "宇治駅（京阪）", "Uji Station (Keihan)", "Q2218758", "宇治", "Uji"),
      st("kameoka", "亀岡駅", "Kameoka Station", "Q1043696", "府の中部・北部", "Central & northern Kyoto Pref."),
      st("fukuchiyama", "福知山駅", "Fukuchiyama Station", "Q1131673", "府の中部・北部", "Central & northern Kyoto Pref."),
      st("higashimaizuru", "東舞鶴駅", "Higashi-Maizuru Station", "Q5753681", "府の中部・北部", "Central & northern Kyoto Pref."),
      st("amanohashidate", "天橋立駅", "Amanohashidate Station", "Q4739922", "府の中部・北部", "Central & northern Kyoto Pref."),
    ],
  },
} as const satisfies Record<string, Area>;

export type AreaId = keyof typeof AREAS;
/** 今、仕入れて公開している地域 */
export const ACTIVE_AREAS: AreaId[] = ["kyoto"];

/** 四角を tile 度ごとに分ける。名前は位置から決まるので、途中で止めても同じ名前で続きから取れる */
export function tilesOf(a: Area): Array<{ id: string; south: number; west: number; north: number; east: number }> {
  const out = [];
  const r = (x: number) => Math.round(x * 1000) / 1000;
  const ny = Math.ceil((a.box.north - a.box.south) / a.tile - 1e-9);
  const nx = Math.ceil((a.box.east - a.box.west) / a.tile - 1e-9);
  for (let i = 0; i < ny; i++) {
    for (let j = 0; j < nx; j++) {
      const south = r(a.box.south + i * a.tile), west = r(a.box.west + j * a.tile);
      out.push({
        id: `${south.toFixed(2)}_${west.toFixed(2)}`, south, west,
        north: r(Math.min(south + a.tile, a.box.north)), east: r(Math.min(west + a.tile, a.box.east)),
      });
    }
  }
  return out;
}

/** 対応している地域の名前（案内文に使う） */
export const coveredNames = () => ({
  ja: ACTIVE_AREAS.map((k) => AREAS[k].name_ja).join("・"),
  en: ACTIVE_AREAS.map((k) => AREAS[k].name_en).join(", "),
});

type Ring = number[][];
/** 県の境界の形（GeoJSON の Polygon か MultiPolygon） */
export type Geo = { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] };
/** 点が多角形の内側か（穴も考える） */
export function insidePolygon(g: Geo, x: number, y: number): boolean {
  const inRing = (ring: Ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}


/** 四角が県の境界に少しでも掛かるか（掛からない四角は問い合わせない） */
export function tileTouches(g: Geo, t: { south: number; west: number; north: number; east: number }): boolean {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  // 境界の点が四角の中にある
  for (const p of polys) for (const ring of p) for (const [x, y] of ring) {
    if (x >= t.west && x <= t.east && y >= t.south && y <= t.north) return true;
  }
  // 四角の中の点（6×6）のどれかが県の中にある（四角が県の内側にすっぽり入っているとき）
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) {
    if (insidePolygon(g, t.west + ((t.east - t.west) * j) / 5, t.south + ((t.north - t.south) * i) / 5)) return true;
  }
  return false;
}
