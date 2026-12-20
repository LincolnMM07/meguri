// めぐりの入り口：地図を読み込んだら層を足し、各画面をつなぐ
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import * as api from "./api";
import { getLang, setLang, t, type Key } from "./i18n";
import { DETAIL_ZOOM, SPOT_LAYERS, geolocate, map } from "./map";
import { ensureStart, renderRoute, setStart, startFeature } from "./route-view";
import { searchInput } from "./search";
import { refreshUserSpots, renderSpot, selectSpot, selectUserSpot } from "./spot-view";
import { renderStamps } from "./stamps";
import { state } from "./state";
import { showTab, toast } from "./ui";
import { $, KIND_COLOR, metersTo, nameOf } from "./util";

geolocate.on("geolocate", (e: GeolocationPosition) => {
  if (!state.devPick && !state.manualStart) { state.me = { lat: e.coords.latitude, lon: e.coords.longitude }; state.meAcc = e.coords.accuracy; }
  // 聖地を登録する画面や、登録された聖地の画面は、現在地がわかったら作り直す（ボタンが押せるようになる）
  // 入力中の文字が消えないように、変わったときだけ作り直す
  if (state.registering && !document.querySelector("#us-form")) renderSpot();
  else if (state.selectedUser != null) {
    const u = state.userSpots.get(state.selectedUser);
    const near = !!(u && state.me && metersTo(state.me, u) <= 100);
    if (near !== !!document.querySelector("#us-yes:not([disabled])") && document.querySelector("#us-yes")) renderSpot();
  }
  autoStamp();
  if (state.waitGpsStart) {
    state.waitGpsStart = false;
    useGpsStart(e.coords.latitude, e.coords.longitude, e.coords.accuracy);
  }
});
// 現在地ボタンをもう一度押したら、GPS の現在地に戻す
geolocate.on("trackuserlocationstart", () => { state.manualStart = false; });

map.on("load", async () => {
  // これまでに押したスタンプ（ルートの名所に 🔴 を付けるため）
  api.stamps(api.deviceId()).then(({ stamps }) => { for (const x of stamps) { state.stamped.add(x.place_id); state.stampDate.set(x.place_id, x.created_at); } if (state.routes.length) renderRoute(); }).catch(() => {});
  try {
    state.meta = await api.loadMeta();
    // 一覧を読む前にスタンプの画面を開いていたら、100名城の数を出すために作り直す
    if (!$("#panel-stamps").hidden) renderStamps();
  } catch { toast(t("error")); }
  ensureStart();
  renderRoute();
  map.addSource("spots", { type: "vector", url: `pmtiles://${location.origin}/data/spots.pmtiles${state.meta ? `?v=${state.meta.version}` : ""}` });
  const spotPaint = {
    "circle-color": ["match", ["get", "kind"], ...Object.entries(KIND_COLOR).flat(), "#546e7a"] as never,
    // 引いて見ているときは点を小さくする（日本全体を見たとき、点が重なり合わないように）
    "circle-radius": ["interpolate", ["linear"], ["zoom"],
      // 人気（0〜100。Wikipedia で読まれた回数を対数にしたもの）。ふつうの名所は 30〜60 なので、よく知られた所（70〜）だけ大きくする
      5, ["interpolate", ["linear"], ["get", "popularity"], 0, 1.5, 50, 2, 100, 4],
      11, ["interpolate", ["linear"], ["get", "popularity"], 0, 4, 40, 5, 70, 8, 100, 12]] as never,
    "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 11, 2] as never,
  };
  map.addLayer({ id: "spots-overview", type: "circle", source: "spots", "source-layer": "overview", maxzoom: DETAIL_ZOOM, paint: spotPaint });
  map.addLayer({ id: "spots", type: "circle", source: "spots", "source-layer": "spots", minzoom: DETAIL_ZOOM, paint: spotPaint });
  map.addLayer({
    id: "spot-labels", type: "symbol", source: "spots", "source-layer": "spots", minzoom: 14.5,
    layout: { "text-font": ["Noto Sans Regular"],
      "text-field": ["coalesce", ["get", getLang() === "en" ? "name_en" : "name_ja"], ["get", "name_ja"]], "text-size": 12,
      "text-offset": [0, 1.2], "text-anchor": "top", "text-optional": true,
    },
    paint: { "text-color": "#3b2a22", "text-halo-color": "#fff", "text-halo-width": 1.5 },
  });
  // ルートの線（道に沿っていない「直線」の目安）と、番号つきの停留所
  map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "route-line", type: "line", source: "route", filter: ["all", ["==", "$type", "LineString"], ["!=", "real", 1]],
    paint: { "line-color": ["get", "color"], "line-width": 4, "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: "route-line-real", type: "line", source: "route", filter: ["all", ["==", "$type", "LineString"], ["==", "real", 1]],
    layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 5, "line-opacity": 0.85 } });
  map.addLayer({ id: "route-stops", type: "circle", source: "route", filter: ["==", "$type", "Point"],
    paint: { "circle-color": ["get", "color"], "circle-radius": 11, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  map.addLayer({ id: "route-num", type: "symbol", source: "route", filter: ["==", "$type", "Point"],
    layout: { "text-font": ["Noto Sans Regular"], "text-field": ["get", "n"], "text-size": 12, "text-allow-overlap": true },
    paint: { "text-color": "#fff" } });
  // ユーザーが登録した聖地（名所とは見た目を変える：ピンクの丸に星）
  map.addSource("user-spots", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "user-spots", type: "circle", source: "user-spots",
    paint: { "circle-color": ["case", ["==", ["get", "wd"], 1], "#7b4fd6", "#e0457b"], "circle-radius": 9, "circle-stroke-color": "#fff", "circle-stroke-width": 2, "circle-opacity": 0.85 } });
  map.addLayer({ id: "user-spots-star", type: "symbol", source: "user-spots",
    layout: { "text-font": ["Noto Sans Regular"], "text-field": "★", "text-size": 11, "text-allow-overlap": true }, paint: { "text-color": "#fff" } });
  refreshUserSpots();
  map.addSource("me", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "me", type: "circle", source: "me",
    paint: { "circle-color": "#1a73e8", "circle-radius": 8, "circle-stroke-color": "#fff", "circle-stroke-width": 3 } });
  // ルートの出発地点（旗の代わりに、黒い丸に「S」）
  map.addSource("start", { type: "geojson", data: startFeature() });
  map.addLayer({ id: "start", type: "circle", source: "start",
    paint: { "circle-color": "#222", "circle-radius": 10, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  // 地名の候補にマウスを乗せたときの印（オレンジの丸）
  map.addSource("geo-preview", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "geo-preview", type: "circle", source: "geo-preview",
    paint: { "circle-color": "#f29d38", "circle-radius": 12, "circle-stroke-color": "#fff", "circle-stroke-width": 3 } });
  map.addLayer({ id: "start-label", type: "symbol", source: "start",
    layout: { "text-font": ["Noto Sans Regular"], "text-field": "S", "text-size": 12, "text-allow-overlap": true }, paint: { "text-color": "#fff" } });

  for (const layer of SPOT_LAYERS) {
    map.on("click", layer, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f || state.devPick || state.pickStart) return;
      const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
      // 点は区画のキーを持っている（タイルの座標は少し丸められていて、区画の境目でずれることがあるため）
      const cell = f.properties?.cell as string | undefined;
      selectSpot(String(f.properties?.id), { lat, lon }, cell);
    });
    map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
  }
  map.on("click", "user-spots", (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    if (!f || state.devPick || state.pickStart) return;
    e.originalEvent.stopPropagation();
    selectUserSpot(Number(f.properties?.id));
  });
  map.on("mouseenter", "user-spots", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "user-spots", () => (map.getCanvas().style.cursor = ""));
  map.on("click", (e) => {
    if (state.pickStart) {
      state.pickStart = false;
      setStart("map", e.lngLat.lat, e.lngLat.lng, null, false);
      showTab("route");
      renderRoute();
      return;
    }
    if (!state.devPick) return;
    setMe(e.lngLat.lat, e.lngLat.lng);
    state.devPick = false;
    toast(`📍 ${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}`);
    renderAll();
  });

  api.hidden().then((h) => { h.hidden.forEach((x) => state.hidden.add(`${x.place_id}:${x.lang}`)); renderSpot(); }).catch(() => {});
  map.on("moveend", refreshUserSpots);
  // 「地図で見ている場所」でめぐるときは、地図を動かすと、めぐる場所の名前も変わる
});

export function setMe(lat: number, lon: number) {
  state.me = { lat, lon };
  state.meAcc = 0; // 手で決めた現在地なので、誤差はない
  state.testLoc = true;
  state.manualStart = true;
  // GPS の追跡が動いていると、地図が本当の現在地に引き戻されるので止める（現在地ボタンでまた始められる）
  if ((geolocate as unknown as { _watchState?: string })._watchState !== "OFF") geolocate.trigger();
  (map.getSource("me") as GeoJSONSource | undefined)?.setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [lon, lat] } });
  autoStamp();
}

/** スタンプが押せたとき：その名所の画面（写真・説明）を開いて、スタンプを「ポン」と押す動きを見せる */
export function gotStamp(id: string, pos?: { lat: number; lon: number }) {
  state.stamped.add(id);
  state.stampDate.set(id, new Date().toISOString());
  state.stampAnim = id;
  if (state.selected === id && !$("#panel-spot").hidden) renderSpot();
  else selectSpot(id, pos);
}

/** 自動スタンプの距離（サーバーの決まりと同じ 50m） */
export const AUTO_STAMP_M = 50;
export const stamping = new Set<string>();
/**
 * 着いたら自動でスタンプ：作ったルートの名所に、現在地が 50m 以内まで近づいたら押す。
 * 現在地の誤差が大きいとき（100m より大きい）は押さない。押せたかどうかは、サーバーがもう一度距離を確かめる
 */
export async function autoStamp() {
  const me = state.me, r = state.routes[state.activeRoute];
  if (!me || (state.meAcc ?? 0) > 100) return;
  // ルートの名所と、いま開いている名所
  const open = state.selected ? state.spots.get(state.selected) : undefined;
  const targets: Array<{ id: string; lat: number; lon: number; name_ja: string; name_en: string | null }> = [...(r?.stops ?? []), ...(open ? [open] : [])];
  for (const s of targets) {
    if (!/^Q\d+$/.test(s.id) || state.stamped.has(s.id) || stamping.has(s.id) || metersTo(me, s) > AUTO_STAMP_M) continue;
    if (state.testLoc) { toast(t("stampTest", { name: nameOf(s) })); gotStamp(s.id, s); renderRoute(); continue; }
    stamping.add(s.id);
    try {
      const res = await api.checkin({ deviceId: api.deviceId(), placeId: s.id, lat: me.lat, lon: me.lon });
      if (res.ok) {
        if (!res.already) { toast(t("stampAuto", { name: nameOf(s) })); gotStamp(s.id, s); }
        else state.stamped.add(s.id);
        renderRoute();
      }
    } catch { /* 次に現在地が変わったとき、もう一度 */ }
    finally { stamping.delete(s.id); }
  }
}

/** 出発地点を決める。前のルートは消す（出発地点が変わると意味がなくなるので） */
/** 現在地から歩く。誤差が大きいとき（パソコンなど）は、ずれた場所から作らないで、駅名を入れてもらう */
export const GPS_MAX_ERROR_M = 2000;
export function useGpsStart(lat: number, lon: number, accuracy: number) {
  if (accuracy > GPS_MAX_ERROR_M) {
    state.routeNotice = { ja: `現在地がうまく取れませんでした（誤差 約${Math.round(accuracy / 1000)}km）。パソコンでは、ネットの接続から大まかな場所を出すため、大きくずれることがあります。上の欄に駅名や地名を入れてください。`,
      en: `Could not get your location accurately (off by about ${Math.round(accuracy / 1000)} km). Computers often guess location from the network. Please type a station or place name above.` };
    renderRoute();
    return;
  }
  setStart("gps", lat, lon, null, false);
  state.area = "gps";
  renderRoute();
}

// ---- 言語 ----
export function renderAll() {
  searchInput.placeholder = t("search");
  $("#lang").textContent = getLang() === "ja" ? "EN" : "日本語";
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((n) => (n.textContent = t(n.dataset.i18n as Key)));
  if (map.getLayer("spot-labels")) map.setLayoutProperty("spot-labels", "text-field", ["coalesce", ["get", getLang() === "en" ? "name_en" : "name_ja"], ["get", "name_ja"]]);
  renderSpot(); renderRoute();
  if (!$("#panel-stamps").hidden) renderStamps();
}
$("#lang").addEventListener("click", () => { setLang(getLang() === "ja" ? "en" : "ja"); renderAll(); });

setLang(getLang());
renderAll();
