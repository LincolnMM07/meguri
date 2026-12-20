// ルートの下の一覧：近くの名所・カフェ・レストラン・駅とバス停
import * as api from "./api";
import { getLang, t, type Key } from "./i18n";
import { cuisineOf, foodAsked, foodByStop, foodCache, foodKey, isFood, shopLink } from "./food";
import { state } from "./state";
import { esc, metersTo, nameOf } from "./util";
import { lastPlanBody, renderRoute } from "./route-view";

/** ルートの近くの駅・バス停（ルートごとに1回だけ聞く）。同じ駅前の「1番乗り場」「2番乗り場」は1つにまとめる */
export const stopsNear = new WeakMap<api.Route, api.StopNear[]>();
export const stopsAsked = new WeakSet<api.Route>();
export const stopName = (x: api.StopNear, lang: "ja" | "en") =>
  lang === "en" ? `${x.name_en ?? x.name}${x.kind === "station" && !/station$/i.test(x.name_en ?? "") ? " Station" : ""}` : `${x.name}${x.kind === "station" && !x.name.endsWith("駅") ? "駅" : ""}`;
export async function loadStopsNear(r: api.Route) {
  if (stopsAsked.has(r)) return;
  stopsAsked.add(r);
  try {
    const { stops } = await api.stopsNear(r.stops.slice(0, 16).map((s) => [s.lat, s.lon]));
    const seen = new Set<string>();
    const list = (stops ?? []).filter((x) => {
      const key = `${x.kind}:${x.name.replace(/[0-9０-９]+番?(乗り場|のりば|乗場)$/, "")}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
    stopsNear.set(r, list);
    if (state.routes[state.activeRoute] === r && list.length) renderRoute();
  } catch { /* 取れなければ出さない */ }
}
/**
 * 「このルートの近くの駅・バス停から歩く」：作品の舞台や名所から始めたルート（歩く時間 0 分で始まる）にだけ出す。
 * 駅・地名・現在地から始めたルートには、もう出発地点があるので出さない
 */
export function stopsNearHtml(r: api.Route): string {
  if (r.legs[0]?.walkMin !== 0) return "";
  const list = stopsNear.get(r);
  if (!list) { loadStopsNear(r); return ""; }
  if (!list.length) return "";
  const lang = getLang();
  const dist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`);
  return `<div class="nearby stops-near" id="sec-stops"><h4>${esc(t("stopsNearTitle"))}</h4><p class="muted small">${esc(t("stopsNearHint"))}</p><ul>${list.map((x, i) => `
    <li><span class="nb-name"><b>${x.kind === "station" ? "🚉" : "🚌"} ${esc(stopName(x, lang))}</b><small>${esc(t("stopsNearDist"))} ${dist(x.m)}</small></span>
      <button class="btn ghost from-stop" data-i="${i}" type="button">${esc(t("walkFromHere"))}</button></li>`).join("")}</ul></div>`;
}
export async function loadFoodNear(r: api.Route) {
  const key = foodKey(r);
  if (foodAsked.has(key)) return;
  foodAsked.add(key);
  try {
    const { food } = await api.foodNear(r.stops.filter((s) => !isFood(s.id)).slice(0, 16).map((s) => [s.lat, s.lon]));
    foodCache.set(key, food ?? []);
    if (state.routes[state.activeRoute] && foodKey(state.routes[state.activeRoute]) === key) renderRoute();
  } catch { /* 取れなければ出さない */ }
}
/**
 * 「近くのカフェ・レストラン」：ルートの名所から 300m 以内のお店（OpenStreetMap）。「＋追加」で名所と同じようにルートに入る
 * （カフェは 30分・レストランは 50分の滞在として計算）。もうルートに入っているお店は出さない
 */
export function foodNearHtml(r: api.Route): string {
  const focus = state.foodFocus ? r.stops.find((s) => s.id === state.foodFocus) : undefined;
  const list = focus ? foodByStop.get(focus.id) : foodCache.get(foodKey(r));
  if (!list) { if (!focus) loadFoodNear(r); return ""; }
  const inRoute = new Set(r.stops.map((s) => s.id));
  const rest = list.filter((x) => !inRoute.has(x.id)).slice(0, 12);
  const lang = getLang();
  const title = focus ? t("foodNearOf", { name: nameOf(focus) }) : t("foodNearTitle");
  return `<div class="nearby food-near" id="sec-food"><h4>🍴 ${esc(title)}</h4>
    ${focus ? `<button class="link" id="food-all" type="button">${esc(t("foodNearAll"))}</button>` : ""}
    <p class="muted small">${esc(t("foodNearHint"))}</p>
    ${rest.length ? `<ul>${rest.map((x) => {
    const cu = cuisineOf(x.cuisine, lang);
    const name = lang === "en" ? x.name_en ?? x.name : x.name;
    return `
    <li><span class="nb-name"><button class="stop" data-id="${esc(x.id)}" type="button"><b>${x.kind === "cafe" ? "☕" : "🍽"} ${esc(name)}</b>
      <small>${esc(t(x.kind === "cafe" ? "foodCafe" : "foodRestaurant"))}${cu ? `${dot()}${esc(cu)}` : ""}${dot()}${esc(t(focus ? "foodFromStop" : "stopsNearDist"))} ${x.m}m</small></button>
      <a class="food-more" href="${esc(shopLink(x))}" target="_blank" rel="noopener">${esc(t("foodMore"))} ↗</a></span>
      <button class="btn add-stop add-food" data-id="${esc(x.id)}" type="button">${esc(t("addStop"))}</button></li>`;
  }).join("")}</ul>` : `<p class="muted small">${esc(t("foodNone"))}</p>`}
    <p class="muted small">${esc(t("foodNearNote"))}</p></div>`;
}
/** 今出しているお店の一覧（追加するときに探す） */
export const foodListOf = (r: api.Route) => [...(foodCache.get(foodKey(r)) ?? []), ...(state.foodFocus ? foodByStop.get(state.foodFocus) ?? [] : [])];

/**
 * 「ルートに足せるもの」の案内。ルートのすぐ下に出し、押すと下の一覧まで動く。
 * 携帯では一覧がずっと下にあって気づきにくいので、数と一緒に出す
 */
export function jumpBarHtml(r: api.Route): string {
  const inRoute = new Set(r.stops.map((s) => s.id));
  const nNear = Math.min(state.nearby.filter((n) => !inRoute.has(n.id)).length, 12);
  const nFood = Math.min((foodCache.get(foodKey(r)) ?? []).filter((x) => !inRoute.has(x.id)).length, 12);
  const nStops = r.legs[0]?.walkMin === 0 ? stopsNear.get(r)?.length ?? 0 : 0;
  const items = [
    // 歩ける範囲に名所がなくても、「もっと見る」で範囲の外を出せるので、案内は出す
    nNear || (!state.nearWide && lastPlanBody) ? `<button class="jump" data-to="sec-nearby" type="button">📍 ${esc(t("jumpNearby"))}${nNear ? ` <b>${nNear}</b>` : ""}</button>` : "",
    nFood ? `<button class="jump" data-to="sec-food" type="button">🍴 ${esc(t("jumpFood"))} <b>${nFood}</b></button>` : "",
    nStops ? `<button class="jump" data-to="sec-stops" type="button">🚉 ${esc(t("jumpStops"))} <b>${nStops}</b></button>` : "",
  ].filter(Boolean);
  if (!items.length) return "";
  return `<div class="jump-bar"><p>⬇ ${esc(t("jumpTitle"))}</p><div class="jump-list">${items.join("")}</div></div>`;
}

/** 一覧の小さな字の区切り（英語の中に「・」を出さない） */
const dot = () => (getLang() === "en" ? " · " : " ・ ");

/** ルートの下に出す、まだ入っていない近くの名所（近い順に12か所まで） */
export function nearbyHtml(r: api.Route): string {
  const inRoute = new Set(r.stops.map((s) => s.id));
  const focus = state.nearFocus ? r.stops.find((s) => s.id === state.nearFocus) : undefined;
  const dist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`);
  const all = state.nearby.filter((n) => !inRoute.has(n.id));
  // 名所を選んだときは、その名所から近い順（直線の距離）
  const list = (focus
    ? all.map((n) => ({ ...n, distanceM: Math.round(metersTo(focus, n)) })).sort((a, b) => a.distanceM - b.distanceM)
    : all).slice(0, state.nearShow);
  // 「もっと見る」：読んである分の続き（12ずつ）。読み終えたら、歩ける範囲の外の名所を1回だけ読む
  const left = all.length - list.length;
  const canWide = !state.nearWide && lastPlanBody !== null;
  const moreBtn = left > 0
    ? `<button class="more-hits" id="near-more" type="button">${esc(t("showMore", { n: left }))}</button>`
    : canWide ? `<button class="more-hits" id="near-more" type="button">${esc(t("nearbyMoreWide"))}</button>` : "";
  if (!list.length && !moreBtn) return "";
  const title = focus ? t("nearbyOf", { name: nameOf(focus) }) : t("nearbyTitle");
  return `<div class="nearby" id="sec-nearby"><h4>📍 ${esc(title)}</h4>
    ${focus ? `<button class="link" id="near-all" type="button">${esc(t("nearbyAll"))}</button>` : ""}
    <p class="muted small">${esc(t("nearbyHint"))}</p><ul>${list.map((n) => `
    <li><button class="stop nb-name" data-id="${n.id}" type="button"><b>${esc(nameOf(n))}</b>
      <small>${esc(t(`kind_${n.kind}` as Key))}${dot()}${esc(t(focus ? "foodFromStop" : "fromStartM"))} ${dist(n.distanceM)}${n.known ? `${dot()}<span class="badge">★ ${esc(t("knownBadge"))}</span>` : ""}</small>
      <span class="see-more">${esc(t("seeDetail"))} ›</span></button>
      <button class="btn add-stop" data-id="${n.id}" type="button">${esc(t("addStop"))}</button></li>`).join("")}</ul>
    ${!list.length ? `<p class="muted small">${esc(t("nearbyNoneInReach"))}</p>` : ""}${moreBtn}</div>`;
}
