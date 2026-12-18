import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import * as api from "./api";
import { getLang, setLang, t, type Key } from "./i18n";

const KIND_COLOR: Record<string, string> = {
  shrine: "#c0392b", temple: "#7a5230", castle: "#2c3e50", garden: "#2e7d32", museum: "#6a1b9a", spot: "#546e7a",
};
const ROUTE_COLOR: Record<string, string> = { classic: "#c0392b", hidden: "#1e6f8e", relaxed: "#6b8e23" };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
/** http(s) のリンクだけを通す（javascript: などを防ぐ） */
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "#");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const nameOf = (p: { name_ja: string; name_en: string | null }) => (getLang() === "en" ? p.name_en ?? p.name_ja : p.name_ja);

/** 出発地点の候補（東山に歩いて入れる駅と、真ん中の八坂神社） */
const START_PRESETS = {
  yasaka: { lat: 35.00369, lon: 135.7785 },       // 八坂神社 西楼門の前
  gionshijo: { lat: 35.00365, lon: 135.77219 },   // 京阪 祇園四条駅
  kiyomizugojo: { lat: 34.99573, lon: 135.76882 }, // 京阪 清水五条駅
  kyoto: { lat: 34.98583, lon: 135.75877 },       // JR 京都駅
} as const;
type StartKey = keyof typeof START_PRESETS | "gps" | "map" | "spot";

const state = {
  spots: new Map<string, api.SpotProps & { lat: number; lon: number }>(),
  hidden: new Set<string>(),           // "Q123:ja"
  selected: null as string | null,
  /** 本当の現在地（スタンプにだけ使う）。テスト用のタップでも決められる */
  me: null as { lat: number; lon: number } | null,
  devPick: false,
  /** 現在地を手で決めた（テスト用のタップ）。GPS の更新で上書きしない */
  manualStart: false,
  /** ルートの出発地点。現在地とは別に持つ（家にいても、京都の旅の計画ができるように） */
  start: { key: "yasaka", lat: START_PRESETS.yasaka.lat, lon: START_PRESETS.yasaka.lon, name: null } as {
    key: StartKey; lat: number; lon: number; name: api.Bilingual | null; placeId?: string;
  },
  /** 地図をタップして出発地点を決める待ち */
  pickStart: false,
  /** 現在地を出発地点にする待ち（GPS の答えを待っている） */
  waitGpsStart: false,
  routes: [] as api.Route[],
  activeRoute: 0,
  routeNotice: null as api.Bilingual | null,
  routeEstimate: null as api.Bilingual | null,
};

// ---- 地図 ----
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty", // 無料・キー不要の地図（© OpenStreetMap contributors）
  center: [135.781, 35.004],
  zoom: 14,
  attributionControl: false,
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Wikidata (CC0) / Wikipedia (CC BY-SA)" }), "bottom-right");
const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true });
map.addControl(geolocate, "top-right");
geolocate.on("geolocate", (e: GeolocationPosition) => {
  if (!state.devPick && !state.manualStart) state.me = { lat: e.coords.latitude, lon: e.coords.longitude };
  if (state.waitGpsStart) {
    state.waitGpsStart = false;
    setStart("gps", e.coords.latitude, e.coords.longitude, null, false);
  }
});
// 現在地ボタンをもう一度押したら、GPS の現在地に戻す
geolocate.on("trackuserlocationstart", () => { state.manualStart = false; });

map.on("load", async () => {
  const fc = await api.loadSpots();
  for (const f of fc.features) {
    const [lon, lat] = f.geometry.coordinates;
    state.spots.set(f.properties.id, { ...f.properties, lat, lon });
  }
  map.addSource("spots", { type: "geojson", data: fc });
  map.addLayer({
    id: "spots", type: "circle", source: "spots",
    paint: {
      "circle-color": ["match", ["get", "kind"], ...Object.entries(KIND_COLOR).flat(), "#546e7a"] as never,
      "circle-radius": ["interpolate", ["linear"], ["get", "popularity"], 0, 5, 40, 9, 100, 12],
      "circle-stroke-color": "#fff", "circle-stroke-width": 2,
    },
  });
  map.addLayer({
    id: "spot-labels", type: "symbol", source: "spots", minzoom: 14.5,
    layout: {
      "text-field": ["get", getLang() === "en" ? "name_en" : "name_ja"], "text-size": 12,
      "text-offset": [0, 1.2], "text-anchor": "top", "text-optional": true,
    },
    paint: { "text-color": "#3b2a22", "text-halo-color": "#fff", "text-halo-width": 1.5 },
  });
  // ルートの線（道に沿っていない「直線」の目安）と、番号つきの停留所
  map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "route-line", type: "line", source: "route", filter: ["==", "$type", "LineString"],
    paint: { "line-color": ["get", "color"], "line-width": 4, "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: "route-stops", type: "circle", source: "route", filter: ["==", "$type", "Point"],
    paint: { "circle-color": ["get", "color"], "circle-radius": 11, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  map.addLayer({ id: "route-num", type: "symbol", source: "route", filter: ["==", "$type", "Point"],
    layout: { "text-field": ["get", "n"], "text-size": 12, "text-allow-overlap": true },
    paint: { "text-color": "#fff" } });
  map.addSource("me", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "me", type: "circle", source: "me",
    paint: { "circle-color": "#1a73e8", "circle-radius": 8, "circle-stroke-color": "#fff", "circle-stroke-width": 3 } });
  // ルートの出発地点（旗の代わりに、黒い丸に「S」）
  map.addSource("start", { type: "geojson", data: startFeature() });
  map.addLayer({ id: "start", type: "circle", source: "start",
    paint: { "circle-color": "#222", "circle-radius": 10, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  map.addLayer({ id: "start-label", type: "symbol", source: "start",
    layout: { "text-field": "S", "text-size": 12, "text-allow-overlap": true }, paint: { "text-color": "#fff" } });

  map.on("click", "spots", (e: MapLayerMouseEvent) => { if (!state.devPick && !state.pickStart) selectSpot(String(e.features?.[0]?.properties?.id)); });
  map.on("mouseenter", "spots", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "spots", () => (map.getCanvas().style.cursor = ""));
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
});

function setMe(lat: number, lon: number) {
  state.me = { lat, lon };
  state.manualStart = true;
  // GPS の追跡が動いていると、地図が本当の現在地に引き戻されるので止める（現在地ボタンでまた始められる）
  if ((geolocate as unknown as { _watchState?: string })._watchState !== "OFF") geolocate.trigger();
  (map.getSource("me") as GeoJSONSource | undefined)?.setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [lon, lat] } });
}

function startFeature(): GeoJSON.Feature {
  return { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [state.start.lon, state.start.lat] } };
}

/** 出発地点を決める。前のルートは消す（出発地点が変わると意味がなくなるので） */
function setStart(key: StartKey, lat: number, lon: number, name: api.Bilingual | null, fly = true, placeId?: string) {
  state.start = { key, lat, lon, name, placeId };
  (map.getSource("start") as GeoJSONSource | undefined)?.setData(startFeature());
  state.routes = []; state.routeNotice = null; state.routeEstimate = null;
  drawRoute();
  if (fly) map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 14), duration: 600 });
}

// ---- 画面の部品 ----
function toast(msg: string) {
  const el = $("#toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout((el as unknown as { _t?: number })._t);
  (el as unknown as { _t?: number })._t = window.setTimeout(() => (el.hidden = true), 3500);
}

function showTab(name: string) {
  document.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  for (const p of ["spot", "route", "stamps"]) $(`#panel-${p}`).hidden = p !== name;
  if (name === "stamps") renderStamps();
}
document.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab!)));

function devLocButton() {
  return `<button class="link dev" id="dev-loc" type="button">🧪 ${esc(state.devPick ? t("devLocOn") : t("devLoc"))}</button>`;
}
function bindDevLoc() {
  document.querySelectorAll<HTMLButtonElement>("#dev-loc").forEach((b) => b.addEventListener("click", () => {
    state.devPick = !state.devPick; renderAll(); if (state.devPick) toast(t("devLocOn"));
  }));
}

// ---- スポット ----
function selectSpot(id: string) {
  const s = state.spots.get(id);
  if (!s) return;
  state.selected = id;
  // スマホでは下にパネルがあるので、スポットが見える位置（画面の上寄り）に動かす
  const wide = window.innerWidth >= 820;
  map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 600,
    offset: wide ? [190, 0] : [0, -window.innerHeight * 0.22] });
  showTab("spot");
  renderSpot();
}

function renderSpot() {
  const el = $("#panel-spot");
  const s = state.selected ? state.spots.get(state.selected) : null;
  if (!s) { el.innerHTML = `<p class="muted">${esc(t("pickSpot"))}</p>${devLocButton()}`; bindDevLoc(); return; }
  const lang = getLang();
  const isHidden = state.hidden.has(`${s.id}:${lang}`);
  const text = lang === "en" ? s.text_en : s.text_ja;
  const facts = s.facts.filter((f) => (lang === "en" ? f.en : f.ja));
  const wiki = lang === "en" && s.enwiki ? s.enwiki : s.jawiki;
  el.innerHTML = `
    <div class="spot-head">
      <span class="kind" style="background:${KIND_COLOR[s.kind] ?? "#546e7a"}">${esc(t(`kind_${s.kind}` as Key))}</span>
      <h2>${esc(nameOf(s))}</h2>
      ${lang === "en" ? `<div class="muted">${esc(s.name_ja)}</div>` : s.name_en ? `<div class="muted">${esc(s.name_en)}</div>` : ""}
    </div>
    ${isHidden ? `<p class="notice">${esc(t("hiddenText"))}</p>` : text ? `<p class="text">${esc(text)}</p><p class="how">${esc(t("howMade"))}</p>` : `<p class="muted">${esc(t("noText"))}</p>`}
    <div class="actions">
      <button class="btn primary" id="btn-checkin" type="button">🔴 ${esc(t("checkin"))}</button>
      <button class="btn ghost" id="btn-start-here" type="button">🚩 ${esc(t("startHere"))}</button>
      ${isHidden ? "" : `<button class="btn ghost" id="btn-report" type="button">${esc(t("report"))}</button>`}
    </div>
    ${facts.length && !isHidden ? `<details class="facts"><summary>${esc(t("facts"))}</summary><dl>${facts.map((f) => `
      <dt>${esc(t(`prop_${f.prop}` as Key))}</dt><dd>${esc((lang === "en" ? f.en : f.ja) ?? "")}${f.url
        ? ` <a class="ref-link" href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener noreferrer">${esc(t("officialSource"))}</a>`
        : f.ref ? ` <span class="ref" title="${esc(t("refMark"))}">✓</span>` : ""}</dd>`).join("")}</dl></details>` : ""}
    <p class="sources">${esc(t("sources"))}：<a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipedia</a> ・ <a href="${esc(s.wikidata)}" target="_blank" rel="noopener">Wikidata</a></p>
    ${devLocButton()}`;
  $("#btn-checkin").addEventListener("click", () => doCheckin(s.id));
  $("#btn-start-here").addEventListener("click", () => {
    // このスポットを出発地点にして、すぐにルートを作る
    setStart("spot", s.lat, s.lon, { ja: s.name_ja, en: s.name_en ?? s.name_ja }, false, s.id);
    showTab("route");
    renderRoute();
    doPlan($("#route-form") as HTMLFormElement);
  });
  document.querySelector("#btn-report")?.addEventListener("click", () => doReport(s.id));
  bindDevLoc();
}

async function doCheckin(placeId: string) {
  if (!state.me) { toast(t("needLocation")); geolocate.trigger(); return; }
  try {
    const r = await api.checkin({ deviceId: api.deviceId(), placeId, lat: state.me.lat, lon: state.me.lon });
    if (r.error) toast(r.error);
    else if (!r.ok) toast(t("stampFar", { d: r.distanceM, r: r.radiusM }));
    else toast(r.already ? t("stampAlready") : t("stampOk"));
  } catch { toast(t("error")); }
}

async function doReport(placeId: string) {
  const reason = prompt(t("reportAsk"));
  if (reason === null) return;
  try {
    await api.report({ placeId, lang: getLang(), reason });
    state.hidden.add(`${placeId}:${getLang()}`);
    toast(t("reported"));
    renderSpot();
  } catch { toast(t("error")); }
}

// ---- ルート ----
const form = { theme: "", minutes: 180, pace: "normal", avoidCrowds: false };
/** 選べるテーマ（データで実際に対応できるものだけ）。value は API が読み取る言葉 */
/** 「tag:」で始まる値は、事実（Wikidata）から決まるテーマ（API の TAG_THEMES） */
const THEME_GROUPS: Array<{ group: Key | null; items: Array<{ value: string; label: Key }> }> = [
  { group: null, items: [{ value: "", label: "theme_any" }] },
  { group: "themeGroup_kind", items: [
    { value: "神社", label: "theme_shrine" },
    { value: "お寺", label: "theme_temple" },
    { value: "美術館", label: "theme_museum" },
  ] },
  { group: "themeGroup_history", items: [
    { value: "歴史", label: "theme_history" },
    { value: "tag:kokuho", label: "theme_kokuho" },
    { value: "tag:era_heian", label: "theme_era_heian" },
    { value: "tag:era_medieval", label: "theme_era_medieval" },
    { value: "tag:era_edo", label: "theme_era_edo" },
    { value: "tag:era_modern", label: "theme_era_modern" },
  ] },
  { group: "themeGroup_faith", items: [
    { value: "tag:reijo", label: "theme_reijo" },
    { value: "tag:amida", label: "theme_amida" },
  ] },
];
const themeOption = (th: { value: string; label: Key }) =>
  `<option value="${th.value}" ${th.value === form.theme ? "selected" : ""}>${esc(t(th.label))}</option>`;

/**
 * 作品のテーマは、配っているスポットのデータ（公式ページで確かめた事実だけが入っている）から作る。
 * ルートにならないので、3か所以上あるものだけを選べるようにする
 */
const MIN_WORK_SPOTS = 3;
function workThemeOptions(): string {
  // 作品ごと・種類ごとに、スポットの数を数える
  const byWork = new Map<string, { type: string; ja: string; en: string | null; n: number }>();
  const byType = new Map<string, number>();
  for (const s of state.spots.values()) {
    const types = new Set<string>();
    for (const f of s.facts) {
      if (!f.prop.startsWith("work_") || !f.key) continue;
      const type = f.prop.slice(5);
      const w = byWork.get(f.key) ?? { type, ja: f.ja ?? f.key, en: f.en, n: 0 };
      w.n++; byWork.set(f.key, w); types.add(type);
    }
    for (const type of types) byType.set(type, (byType.get(type) ?? 0) + 1);
  }
  const lang = getLang();
  const groups: string[] = [];
  for (const type of ["anime", "game"] as const) {
    const items: string[] = [];
    if ((byType.get(type) ?? 0) >= MIN_WORK_SPOTS) items.push(themeOption({ value: `tag:${type}`, label: `theme_${type}_all` }));
    for (const [key, w] of byWork) {
      if (w.type !== type || w.n < MIN_WORK_SPOTS) continue;
      const value = `tag:work:${key}`;
      items.push(`<option value="${esc(value)}" ${value === form.theme ? "selected" : ""}>${esc((lang === "en" ? w.en : null) ?? w.ja)}（${w.n}）</option>`);
    }
    if (items.length) groups.push(`<optgroup label="${esc(t(`themeGroup_${type}`))}">${items.join("")}</optgroup>`);
  }
  return groups.join("");
}

function renderRoute() {
  const el = $("#panel-route");
  const lang = getLang();
  const r = state.routes[state.activeRoute];
  el.innerHTML = `
    <form id="route-form" class="route-form">
      <label>${esc(t("theme"))}<select name="theme">${THEME_GROUPS.map((g) => g.group
        ? `<optgroup label="${esc(t(g.group))}">${g.items.map(themeOption).join("")}</optgroup>`
        : g.items.map(themeOption).join("")).join("")}${workThemeOptions()}</select></label>
      <div class="row">
        <label>${esc(t("time"))}<select name="minutes">${[60, 120, 180, 240, 360].map((m) =>
          `<option value="${m}" ${m === form.minutes ? "selected" : ""}>${m >= 60 ? `${m / 60}${lang === "en" ? "h" : "時間"}` : m}</option>`).join("")}</select></label>
        <label>${esc(t("pace"))}<select name="pace">${["slow", "normal", "fast"].map((p) =>
          `<option value="${p}" ${p === form.pace ? "selected" : ""}>${esc(t(`pace_${p}` as Key))}</option>`).join("")}</select></label>
      </div>
      <label class="check"><input type="checkbox" name="avoidCrowds" ${form.avoidCrowds ? "checked" : ""}/> ${esc(t("avoidCrowds"))}</label>
      <label>${esc(t("startLabel"))}<select name="start" id="start-select">${startOptions()}</select></label>
      ${state.pickStart ? `<p class="notice">${esc(t("pickStartOn"))}</p>` : ""}
      <button class="btn primary wide" type="submit">${esc(t("makeRoute"))}</button>
    </form>
    ${state.routeNotice ? `<p class="notice">${esc(state.routeNotice[lang])}</p>` : ""}
    ${state.routes.length ? `
      <div class="route-tabs">${state.routes.map((x, i) => `<button class="route-tab ${i === state.activeRoute ? "active" : ""}" data-i="${i}" style="--c:${ROUTE_COLOR[x.variant]}" type="button">${esc(x.title[lang])}<small>${x.stops.length}${lang === "en" ? " stops" : "か所"}・${fmtMin(x.totalMin)}</small></button>`).join("")}</div>
      ${r ? `<div class="route-detail">
        <p class="text">${esc(r.story[lang])}</p>
        <ol class="stops">${r.stops.map((s, i) => `
          <li><span class="leg">🚶 ${esc(t("walk"))} ${r.legs[i].walkMin}${esc(t("minutes"))}</span>
            <button class="stop" data-id="${s.id}" type="button"><b>${i + 1}. ${esc(nameOf(s))}</b>
            <small>${esc(t("arrive"))} +${fmtMin(s.arriveMin)} ・ ${esc(t("stay"))} ${s.stayMin}${esc(t("minutes"))}</small></button></li>`).join("")}</ol>
        <p class="muted small">⚠ ${esc(state.routeEstimate?.[lang] ?? "")}</p>
        <a class="btn ghost wide" target="_blank" rel="noopener" href="${esc(mapsLink(r))}">${esc(t("openMaps"))}</a>
      </div>` : ""}` : ""}`;
  const f = $("#route-form") as HTMLFormElement;
  f.addEventListener("submit", (e) => { e.preventDefault(); doPlan(f); });
  ($("#start-select") as HTMLSelectElement).addEventListener("change", (e) => {
    const key = (e.target as HTMLSelectElement).value as StartKey;
    saveForm(f);
    state.pickStart = false; state.waitGpsStart = false;
    if (key === "map") { state.pickStart = true; toast(t("pickStartOn")); renderRoute(); return; }
    if (key === "gps") {
      // すでに GPS を追っているなら、その現在地を使う（ボタンを押すと追跡が止まってしまうので）
      const watching = (geolocate as unknown as { _watchState?: string })._watchState !== "OFF";
      if (watching && state.me && !state.manualStart) { setStart("gps", state.me.lat, state.me.lon, null); renderRoute(); return; }
      state.waitGpsStart = true; geolocate.trigger(); return;
    }
    if (key in START_PRESETS) {
      const p = START_PRESETS[key as keyof typeof START_PRESETS];
      setStart(key, p.lat, p.lon, null);
      renderRoute();
    }
  });
  el.querySelectorAll<HTMLButtonElement>(".route-tab").forEach((b) => b.addEventListener("click", () => { state.activeRoute = Number(b.dataset.i); drawRoute(); renderRoute(); }));
  el.querySelectorAll<HTMLButtonElement>(".stop").forEach((b) => b.addEventListener("click", () => selectSpot(b.dataset.id!)));
}

/** 出発地点の選択肢。スポットや地図で選んだときは、その場所も一番上に出す */
function startOptions() {
  const lang = getLang();
  const keys: StartKey[] = ["yasaka", "gionshijo", "kiyomizugojo", "kyoto", "map", "gps"];
  const cur = state.start;
  const extra = cur.key === "spot" && cur.name ? `<option value="spot" selected>📍 ${esc(cur.name[lang])}</option>`
    : cur.key === "map" ? `<option value="map-picked" selected>📍 ${esc(t("pickedStart"))}</option>`
    : cur.key === "gps" ? `<option value="gps-picked" selected>📍 ${esc(t("start_gps"))}</option>` : "";
  return extra + keys.map((k) => `<option value="${k}" ${!extra && k === cur.key ? "selected" : ""}>${esc(t(`start_${k}` as Key))}</option>`).join("");
}

function saveForm(f: HTMLFormElement) {
  const fd = new FormData(f);
  form.theme = String(fd.get("theme") ?? "");
  form.minutes = Number(fd.get("minutes"));
  form.pace = String(fd.get("pace"));
  form.avoidCrowds = fd.get("avoidCrowds") === "on";
}

const fmtMin = (m: number) => {
  const h = Math.floor(m / 60), mm = m % 60;
  if (getLang() === "en") return h ? `${h}h${mm ? ` ${mm}m` : ""}` : `${mm} min`;
  return h ? `${h}時間${mm ? `${mm}分` : ""}` : `${mm}分`;
};

/** 道順は Google マップに任せる（外部リンクで渡すだけ） */
function mapsLink(r: api.Route) {
  const last = r.stops[r.stops.length - 1];
  const p = new URLSearchParams({ api: "1", travelmode: "walking", destination: `${last.lat},${last.lon}` });
  p.set("origin", `${state.start.lat},${state.start.lon}`);
  const mid = r.stops.slice(0, -1).map((s) => `${s.lat},${s.lon}`).join("|");
  if (mid) p.set("waypoints", mid);
  return `https://www.google.com/maps/dir/?${p}`;
}

async function doPlan(f: HTMLFormElement) {
  saveForm(f);
  state.pickStart = false;
  const btn = f.querySelector("button[type=submit]") as HTMLButtonElement;
  btn.disabled = true; btn.textContent = t("making");
  try {
    const res = await api.planRoutes({ lat: state.start.lat, lon: state.start.lon, startPlaceId: state.start.placeId ?? null, ...form });
    if (res.error) { toast(res.error); return; }
    state.routes = res.routes; state.activeRoute = 0;
    state.routeNotice = res.notice; state.routeEstimate = res.estimate;
    if (!res.routes.length && !res.outOfArea) toast(t("noRoute"));
    drawRoute();
  } catch { toast(t("error")); }
  finally { renderRoute(); }
}

function drawRoute() {
  const r = state.routes[state.activeRoute];
  const src = map.getSource("route") as GeoJSONSource | undefined;
  if (!src) return;
  if (!r) { src.setData({ type: "FeatureCollection", features: [] }); return; }
  const color = ROUTE_COLOR[r.variant];
  const coords: [number, number][] = [[state.start.lon, state.start.lat], ...r.stops.map((s) => [s.lon, s.lat] as [number, number])];
  src.setData({
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { color }, geometry: { type: "LineString", coordinates: coords } },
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

// ---- スタンプ ----
async function renderStamps() {
  const el = $("#panel-stamps");
  el.innerHTML = `<h3>${esc(t("myStamps"))}</h3><p class="muted">…</p>`;
  try {
    const { stamps } = await api.stamps(api.deviceId());
    el.innerHTML = `<h3>${esc(t("myStamps"))}</h3>${stamps.length ? `<ul class="stamps">${stamps.map((s) => `
      <li><button class="stop" data-id="${s.place_id}" type="button"><span class="seal">印</span><b>${esc(nameOf(s))}</b>
      <small>${new Date(s.created_at).toLocaleString(getLang() === "en" ? "en-US" : "ja-JP")}</small></button></li>`).join("")}</ul>` : `<p class="muted">${esc(t("noStamps"))}</p>`}`;
    el.querySelectorAll<HTMLButtonElement>(".stop").forEach((b) => b.addEventListener("click", () => selectSpot(b.dataset.id!)));
  } catch { el.innerHTML = `<p class="notice">${esc(t("error"))}</p>`; }
}

// ---- 検索 ----
const searchInput = $("#search") as HTMLInputElement;
const results = $("#search-results");
let searchTimer = 0;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (!q) { results.hidden = true; return; }
  searchTimer = window.setTimeout(async () => {
    try {
      const { results: rs } = await api.search(q);
      results.innerHTML = rs.length ? rs.slice(0, 8).map((r) => `<button type="button" data-id="${r.id}"><span class="dot" style="background:${KIND_COLOR[r.kind] ?? "#546e7a"}"></span>${esc(nameOf(r))}</button>`).join("") : `<div class="muted pad">—</div>`;
      results.hidden = false;
      results.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
        results.hidden = true; searchInput.value = ""; selectSpot(b.dataset.id!);
      }));
    } catch { /* 検索の失敗は静かに無視 */ }
  }, 250);
});
$("#search-form").addEventListener("submit", (e) => { e.preventDefault(); (results.querySelector("button") as HTMLButtonElement | null)?.click(); });

// ---- 言語 ----
function renderAll() {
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
