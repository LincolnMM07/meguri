// ルートを変える（＋追加・✕ 外す）と、地図に道順を描く
import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import * as api from "./api";
import { getLang } from "./i18n";
import { isFood } from "./food";
import { map } from "./map";
import { fmtMin, insertPos, retime, timeLabel, walkM } from "./route-calc";
import { form, state } from "./state";
import { ROUTE_COLOR, nameOf } from "./util";
import { renderRoute } from "./route-view";

/** ルートを入れかえて描き直す（道に沿った道順と時間は、あらためて聞き直す） */
export function replaceRoute(r: api.Route, nr: api.Route) {
  state.routes = state.routes.map((y) => (y === r ? nr : y));
  drawRoute();
  renderRoute();
}

/**
 * 「＋追加」：いちばん遠回りにならない位置に入れて、歩く時間と到着の目安を計算し直す。
 * ③で決めた時間をこえるときは、何分こえるかを伝えて、追加してよいかを聞く
 */
export function addStop(r: api.Route, x: api.Nearby) {
  // カフェ・レストランの滞在は、ゆったりコースでも同じ
  const stayMin = isFood(x.id) ? x.stayMin : Math.round(x.stayMin * (r.variant === "relaxed" ? 1.5 : 1));
  const added: api.Stop = { id: x.id, name_ja: x.name_ja, name_en: x.name_en, kind: x.kind as api.Stop["kind"], lat: x.lat, lon: x.lon, arriveMin: 0, stayMin };
  // 始めの名所が決まっているとき（歩く時間 0 分で始まる）は、その前には入れない
  const pos = insertPos(state.start, r.stops, added, r.legs[0]?.walkMin === 0);
  const nr = retime(r, [...r.stops.slice(0, pos), added, ...r.stops.slice(pos)], state.start, form.pace);
  const over = nr.totalMin - form.minutes;
  if (over > 0 && !confirm(getLang() === "en"
    ? `Adding ${nameOf(x)} makes this route about ${over} min longer than the ${form.minutes / 60}h you chose (about ${fmtMin(nr.totalMin)} in total). Add it?`
    : `「${x.name_ja}」を追加すると、③で決めた${timeLabel(form.minutes)}を約${over}分こえます（合計 約${fmtMin(nr.totalMin)}）。追加しますか？`)) return;
  replaceRoute(r, nr);
}

/** 「✕ 外す」：その名所をルートから外して、時間を計算し直す。外した名所は下の一覧に戻る（また追加できる） */
export function removeStop(r: api.Route, id: string) {
  const s = r.stops.find((x) => x.id === id);
  if (!s || r.stops.length <= 1) return;
  // カフェ・レストランは、外すと下の「近くのカフェ・レストラン」に自然に戻る
  if (!isFood(id) && !state.nearby.some((n) => n.id === id)) {
    state.nearby.push({ id: s.id, name_ja: s.name_ja, name_en: s.name_en, kind: s.kind, lat: s.lat, lon: s.lon,
      distanceM: Math.round(walkM(state.start, s) / 1.3), known: false, stayMin: Math.round(s.stayMin / (r.variant === "relaxed" ? 1.5 : 1)) });
    state.nearby.sort((a, b) => a.distanceM - b.distanceM);
  }
  replaceRoute(r, retime(r, r.stops.filter((x) => x.id !== id), state.start, form.pace));
}

/** 道に沿った道順が取れたルート（線の点の列） */
export const realWalk = new WeakMap<api.Route, [number, number][]>();
export const walkAsked = new WeakSet<api.Route>();
/** ルート1本の道順を、1回だけ聞く。取れたら、歩く時間と到着の目安を道のりで計算し直す */
export async function loadWalk(r: api.Route, coords: [number, number][]) {
  if (walkAsked.has(r)) return;
  walkAsked.add(r);
  try {
    const w = await api.walk(coords);
    if (w.error || w.legs.length !== r.legs.length) return;
    const kmh = { slow: 3.2, normal: 4.0, fast: 4.8 }[form.pace as "slow" | "normal" | "fast"] ?? 4.0;
    let shift = 0;
    r.legs.forEach((leg, i) => {
      const min = Math.round((w.legs[i] / 1000 / kmh) * 60);
      shift += min - leg.walkMin;
      leg.walkMin = min; leg.distanceM = w.legs[i];
      r.stops[i].arriveMin += shift;
    });
    r.walkMin = r.legs.reduce((a, l) => a + l.walkMin, 0);
    // 説明文の合計時間も、道のりで計算した時間に書きかえる（書き方はサーバーと同じ）
    const dur = (m: number) => {
      const h = Math.floor(m / 60), mm = m % 60;
      return { ja: h ? `約${h}時間${mm ? `${mm}分` : ""}` : `約${mm}分`, en: h ? `about ${h}h${mm ? ` ${mm}min` : ""}` : `about ${mm} min` };
    };
    const before = dur(r.totalMin);
    r.totalMin += shift;
    const after = dur(r.totalMin);
    r.story = { ja: r.story.ja.replace(before.ja, after.ja), en: r.story.en.replace(before.en, after.en) };
    const over = r.totalMin - form.minutes;
    if (over > 0) r.story = { ja: `${r.story.ja}実際の道のりで計算すると、選んだ時間より約${over}分長くなります。`, en: `${r.story.en} On actual roads it takes about ${over} min longer than the time you chose.` };
    realWalk.set(r, w.path);
    if (state.routes[state.activeRoute] === r) { drawRoute(); renderRoute(); }
  } catch { /* 取れなければ、直線の目安のまま */ }
}

export function drawRoute() {
  const r = state.routes[state.activeRoute];
  const src = map.getSource("route") as GeoJSONSource | undefined;
  if (!src) return;
  if (!r) { src.setData({ type: "FeatureCollection", features: [] }); return; }
  const color = ROUTE_COLOR[r.variant];
  const coords: [number, number][] = [[state.start.lon, state.start.lat], ...r.stops.map((s) => [s.lon, s.lat] as [number, number])];
  const real = realWalk.get(r);
  if (!real) loadWalk(r, coords);
  src.setData({
    type: "FeatureCollection",
    features: [
      // 道順が取れたら道に沿った線（実線）、取れるまでは直線の目安（点線）
      { type: "Feature", properties: { color, real: real ? 1 : 0 }, geometry: { type: "LineString", coordinates: real ?? coords } },
      ...r.stops.map((s, i) => ({ type: "Feature" as const, properties: { color, n: String(i + 1) }, geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] } })),
    ],
  });
  const b = new maplibregl.LngLatBounds();
  coords.forEach((c) => b.extend(c));
  // パネルに隠れないように余白を取る（スマホは下、PCは左にパネルがある）
  const wide = window.innerWidth >= 820;
  const padding = wide
    ? { top: 80, bottom: 40, left: 420, right: 60 }
    : { top: 80, bottom: window.innerHeight * 0.48, left: 30, right: 30 };
  map.fitBounds(b, { padding, maxZoom: 16, duration: 700 });
}
