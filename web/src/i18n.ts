export type Lang = "ja" | "en";

const dict = {
  tagline: { ja: "めぐり", en: "Kyoto walks" },
  search: { ja: "スポットを探す（例：清水寺）", en: "Search places (e.g. Kiyomizu)" },
  tabSpot: { ja: "スポット", en: "Place" },
  tabRoute: { ja: "ルート", en: "Route" },
  tabStamps: { ja: "スタンプ", en: "Stamps" },
  pickSpot: { ja: "地図のスポットをタップすると、解説が出ます。", en: "Tap a place on the map to see its story." },
  kind_shrine: { ja: "神社", en: "Shrine" },
  kind_temple: { ja: "寺院", en: "Temple" },
  kind_castle: { ja: "城", en: "Castle" },
  kind_garden: { ja: "庭園", en: "Garden" },
  kind_museum: { ja: "博物館・美術館", en: "Museum" },
  kind_spot: { ja: "名所", en: "Landmark" },
  facts: { ja: "事実（出典つき）", en: "Facts (with sources)" },
  prop_founded: { ja: "創建・成立", en: "Founded" },
  prop_founder: { ja: "創設者", en: "Founder" },
  prop_heritage: { ja: "文化財など", en: "Designation" },
  prop_deity: { ja: "祭神・本尊", en: "Deity / main image" },
  prop_style: { ja: "建築様式", en: "Style" },
  prop_part_of: { ja: "含まれるもの", en: "Part of" },
  prop_work_anime: { ja: "アニメ・マンガの舞台", en: "Anime / manga setting" },
  prop_work_game: { ja: "ゲームとのつながり", en: "Video game link" },
  officialSource: { ja: "出典（公式）", en: "Source (official)" },
  refMark: { ja: "Wikidata に出典あり", en: "Referenced on Wikidata" },
  howMade: {
    ja: "この解説は、Wikidata の事実をもとに自動で作りました（AIは使っていません）。",
    en: "This text was generated automatically from Wikidata facts (no AI).",
  },
  sources: { ja: "出典", en: "Sources" },
  hiddenText: {
    ja: "この解説は、報告があったため確認中です。出典のページをご覧ください。",
    en: "This text is under review after a report. Please see the sources.",
  },
  noText: { ja: "英語の解説はまだありません。", en: "No English description yet." },
  report: { ja: "間違いを報告", en: "Report a mistake" },
  reportAsk: { ja: "どこが間違っていますか？（任意）", en: "What is wrong? (optional)" },
  reported: { ja: "報告しました。この解説は非表示になりました。", en: "Thanks. This text is now hidden." },
  checkin: { ja: "スタンプを押す", en: "Get stamp" },
  stampOk: { ja: "スタンプを押しました！", en: "Stamp collected!" },
  stampAlready: { ja: "このスタンプは押してあります。", en: "You already have this stamp." },
  stampFar: { ja: "まだ遠いです（あと約{d}m）。{r}m以内に近づいてください。", en: "Too far (about {d} m). Get within {r} m." },
  needLocation: { ja: "現在地が分かりません。位置情報を許可するか、下の「テスト用」で地図をタップしてください。", en: "Location unknown. Allow location, or use test mode below and tap the map." },
  theme: { ja: "テーマ", en: "Theme" },
  theme_any: { ja: "指定なし（人気の場所から）", en: "Any (popular places)" },
  theme_shrine: { ja: "神社", en: "Shrines" },
  theme_temple: { ja: "お寺", en: "Temples" },
  theme_history: { ja: "歴史・文化財", en: "History & heritage" },
  theme_museum: { ja: "美術館・博物館", en: "Museums" },
  theme_kokuho: { ja: "国宝・重要文化財", en: "National Treasures & Important Cultural Properties" },
  theme_era_heian: { ja: "平安時代までにできた場所", en: "Founded by the Heian period" },
  theme_era_medieval: { ja: "鎌倉・室町時代にできた場所", en: "Founded in Kamakura–Muromachi" },
  theme_era_edo: { ja: "安土桃山・江戸時代にできた場所", en: "Founded in Azuchi-Momoyama–Edo" },
  theme_era_modern: { ja: "明治より後にできた場所", en: "Founded in Meiji or later" },
  theme_reijo: { ja: "霊場・札所めぐり", en: "Pilgrimage temples & shrines" },
  theme_amida: { ja: "阿弥陀如来をまつるお寺", en: "Temples of Amida Buddha" },
  themeGroup_kind: { ja: "場所の種類", en: "Kind of place" },
  themeGroup_history: { ja: "歴史・時代", en: "History & eras" },
  themeGroup_faith: { ja: "信仰・巡礼", en: "Faith & pilgrimage" },
  themeGroup_anime: { ja: "アニメ・マンガの舞台", en: "Anime & manga settings" },
  themeGroup_game: { ja: "ゲームとつながる場所", en: "Video game places" },
  theme_anime_all: { ja: "アニメ・マンガの舞台（すべて）", en: "All anime & manga settings" },
  theme_game_all: { ja: "ゲームとつながる場所（すべて）", en: "All video game places" },
  time: { ja: "使える時間", en: "Time" },
  pace: { ja: "歩くペース", en: "Pace" },
  pace_slow: { ja: "ゆっくり", en: "Slow" },
  pace_normal: { ja: "普通", en: "Normal" },
  pace_fast: { ja: "たくさん回りたい", en: "See more" },
  avoidCrowds: { ja: "混雑を避ける", en: "Avoid crowds" },
  makeRoute: { ja: "ルートを作る（3案）", en: "Make 3 routes" },
  making: { ja: "作っています…", en: "Planning…" },
  minutes: { ja: "分", en: "min" },
  walk: { ja: "徒歩", en: "walk" },
  arrive: { ja: "到着の目安", en: "arrive" },
  stay: { ja: "滞在", en: "stay" },
  openMaps: { ja: "Googleマップで道順を見る", en: "Open walking directions in Google Maps" },
  startLabel: { ja: "出発地点", en: "Start from" },
  startOther: { ja: "ほかの決め方", en: "Other" },
  start_map: { ja: "地図をタップして選ぶ…", en: "Tap the map to choose…" },
  start_gps: { ja: "現在地", en: "My location" },
  pickedStart: { ja: "地図で選んだ地点", en: "Point chosen on the map" },
  pickStartOn: { ja: "地図をタップして、出発地点を選んでください。", en: "Tap the map to choose your start point." },
  startHere: { ja: "ここから出発", en: "Start here" },
  noRoute: { ja: "時間内に回れるスポットが見つかりませんでした。時間を増やすか、出発地点を変えてください。", en: "No places fit in this time. Try more time or another start point." },
  myStamps: { ja: "集めたスタンプ", en: "Your stamps" },
  noStamps: { ja: "まだスタンプはありません。スポットの近くで「スタンプを押す」を押してください。", en: "No stamps yet. Visit a place and tap “Get stamp”." },
  devLoc: { ja: "テスト用：地図をタップした場所を現在地にする", en: "Test mode: tap the map to set your location" },
  devLocOn: { ja: "地図をタップして現在地を決めてください", en: "Tap the map to set your location" },
  attribution: { ja: "事実：Wikidata（CC0）／解説の元：Wikipedia（CC BY-SA）", en: "Facts: Wikidata (CC0) / Source: Wikipedia (CC BY-SA)" },
  error: { ja: "うまくいきませんでした。時間をおいて、もう一度お試しください。", en: "Something went wrong. Please try again." },
} as const;

export type Key = keyof typeof dict;
let lang: Lang = (localStorage.getItem("meguri.lang") as Lang) || (navigator.language.startsWith("ja") ? "ja" : "en");

export const getLang = () => lang;
export function setLang(l: Lang) {
  lang = l;
  localStorage.setItem("meguri.lang", l);
  document.documentElement.lang = l;
}
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  let s: string = dict[key][lang];
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
  return s;
}
