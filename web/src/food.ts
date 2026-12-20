// カフェ・レストランの表示の道具（営業時間・料理の名前・リンク）
import * as api from "./api";
import { getLang } from "./i18n";

/**
 * OSM の営業時間の書き方（例：Apr 01-Nov 15 Mo-Su 08:30-17:00; Nov 16-Mar 31 Mo-Su 09:00-16:00）を、
 * 曜日・月の名前だけ日本語に置きかえる（意味は変えない。読み取れない書き方はそのまま出す）
 */
export const OH_JA: Record<string, string> = {
  Mo: "月", Tu: "火", We: "水", Th: "木", Fr: "金", Sa: "土", Su: "日", PH: "祝日",
  Jan: "1月", Feb: "2月", Mar: "3月", Apr: "4月", May: "5月", Jun: "6月", Jul: "7月", Aug: "8月", Sep: "9月", Oct: "10月", Nov: "11月", Dec: "12月",
  off: "休み", closed: "休み",
};
export function hoursText(h: string) {
  if (getLang() === "en") return h;
  if (h.trim() === "24/7") return "24時間";
  return h.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|off|closed)\b/g, (m) => OH_JA[m])
    .replace(/(\d+月) 0?(\d+)日?/g, "$1$2日").replace(/\s*;\s*/g, " ／ ").replace(/:\s/g, " ");
}

/** 近くの食事・カフェは Google マップで探してもらう（店のデータは持たない。閉店した店を出してしまわないように） */
export function foodLink(lat: number, lon: number) {
  return `https://www.google.com/maps/search/${encodeURIComponent(getLang() === "en" ? "restaurants cafes" : "飲食店 カフェ")}/@${lat.toFixed(5)},${lon.toFixed(5)},17z`;
}

/** カフェ・レストラン（id が「food:」で始まる。名所ではないので、解説やスタンプはない） */
export const isFood = (id: string) => id.startsWith("food:");
/** カフェの滞在 30分・レストラン 50分（目安） */
export const FOOD_STAY = { cafe: 30, restaurant: 50 } as const;
export const foodAsNearby = (x: api.FoodNear): api.Nearby => ({ id: x.id, name_ja: x.name, name_en: x.name_en, kind: x.kind, lat: x.lat, lon: x.lon, distanceM: x.m, known: false, stayMin: FOOD_STAY[x.kind] });
/** 近くのカフェ・レストランは、ルートの名所（お店を除く）ごとに1回だけ聞く。お店を足したり外したりしても聞き直さない */
export const foodCache = new Map<string, api.FoodNear[]>();
export const foodAsked = new Set<string>();
export const foodKey = (r: api.Route) => r.stops.filter((s) => !isFood(s.id)).map((s) => s.id).join(",");
/** 料理の種類（OpenStreetMap の cuisine）を、よくあるものだけ言葉にする */
export const CUISINE_JA: Record<string, string> = { ramen: "ラーメン", japanese: "和食", sushi: "寿司", soba: "そば", udon: "うどん", noodle: "麺", coffee_shop: "コーヒー", italian: "イタリアン", chinese: "中華", curry: "カレー", burger: "ハンバーガー", yakiniku: "焼肉", tempura: "天ぷら", donburi: "丼", okonomiyaki: "お好み焼き", pizza: "ピザ", french: "フレンチ", korean: "韓国料理", cake: "ケーキ", tea: "お茶", ice_cream: "アイス", western: "洋食", sweets: "甘味", japanese_sweets: "和菓子", wagashi: "和菓子", izakaya: "居酒屋", yakitori: "焼き鳥", tonkatsu: "とんかつ", bakery: "パン", sandwich: "サンドイッチ", steak_house: "ステーキ", seafood: "海鮮", kaiseki: "懐石", gyudon: "牛丼", chicken: "チキン", indian: "インド料理", thai: "タイ料理" };
export const cuisineOf = (c: string | null, lang: "ja" | "en") => {
  if (!c) return "";
  const parts = c.split(/[;,]/).map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 2);
  return lang === "en" ? parts.map((x) => x.replace(/_/g, " ")).join(", ") : parts.map((x) => CUISINE_JA[x]).filter(Boolean).join("・");
};

/** お店の中身（写真・メニュー・口コミ・営業時間）は Google マップで見る。名前と場所で探す */
export const shopLink = (x: api.FoodNear) => `https://www.google.com/maps/search/${encodeURIComponent(x.name)}/@${x.lat.toFixed(5)},${x.lon.toFixed(5)},18z`;
/** 名所ごとの近くのお店（「近くの食事」を押したときに聞く） */
export const foodByStop = new Map<string, api.FoodNear[]>();
