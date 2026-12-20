import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import "./style.css";
import * as api from "./api";
import { getLang, setLang, t, type Key } from "./i18n";

const KIND_COLOR: Record<string, string> = {
  shrine: "#c0392b", temple: "#7a5230", castle: "#2c3e50", garden: "#2e7d32", museum: "#6a1b9a", onsen: "#d35400", roadside: "#00838f", spot: "#546e7a",
};
const ROUTE_COLOR: Record<string, string> = { classic: "#c0392b", hidden: "#1e6f8e", relaxed: "#6b8e23" };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
/** http(s) のリンクだけを通す（javascript: などを防ぐ） */
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "#");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const nameOf = (p: { name_ja: string; name_en: string | null }) => (getLang() === "en" ? p.name_en ?? p.name_ja : p.name_ja);

/**
 * 出発地点の候補は、対応している地域の駅（meta.json の starts）。位置は仕入れのときに OpenStreetMap から引いたもの。
 * "gps"・"map"・"spot" 以外のキーは、その駅のキー
 */
type StartKey = string;
const preset = (key: string) => state.meta?.starts.find((s) => s.key === key);

/** 区画の大きさ（度）。ingest/src/load.ts の CELL と同じ */
const cellKey = (lat: number, lon: number, size: number) => `${Math.floor(lat / size)}_${Math.floor(lon / size)}`;
/** 地図に描く名所の点は PMTiles（1つのファイルの、見ている場所の部分だけを読む）。ingest/src/pmtiles.ts で作る */
maplibregl.addProtocol("pmtiles", new Protocol().tile);
/** これより寄ったら全部の名所（層 spots）、引いているときは人気の上位だけ（層 overview）。pmtiles.ts の PM_ZOOM.detail と同じ */
const DETAIL_ZOOM = 12;
/** 名所の点の地図の層（押したときの動きは、どちらも同じ） */
const SPOT_LAYERS = ["spots-overview", "spots"] as const;

const state = {
  meta: null as api.Meta | null,
  /** 読んだ区画のスポット（区画のキー → スポット） */
  cells: new Map<string, GeoJSON.Feature<GeoJSON.Point, api.SpotProps>[]>(),
  cellLoading: new Map<string, Promise<void>>(),
  spots: new Map<string, api.SpotProps & { lat: number; lon: number }>(),
  hidden: new Set<string>(),           // "Q123:ja"
  selected: null as string | null,
  /** 本当の現在地（スタンプにだけ使う）。テスト用のタップでも決められる */
  me: null as { lat: number; lon: number } | null,
  /** 現在地の誤差（m）。パソコンはネットの接続から出すので、何十km もずれることがある */
  meAcc: Infinity,
  /** ユーザーが登録した聖地（見えている範囲の分） */
  userSpots: new Map<number, api.UserSpot>(),
  selectedUser: null as number | null,
  /** 聖地を登録する画面を開いているか */
  registering: false,
  devPick: false,
  /** 現在地を手で決めた（テスト用のタップ）。GPS の更新で上書きしない */
  manualStart: false,
  /** ルートの出発地点。現在地とは別に持つ（家にいても、京都の旅の計画ができるように） */
  // 地域の情報を読むまでの仮の値（読んだら、地図の真ん中にいちばん近い駅にする）
  start: { key: "", lat: 35.004, lon: 135.781, name: null } as {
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
  /** 歩ける範囲にないときの、近い順の場所（押すとそこから作る） */
  suggest: [] as api.Suggest[],
  /** ルートに入らなかった近くの名所（「＋追加」で入れられる） */
  nearby: [] as api.Nearby[],
  /** スタンプを押した名所（ルートの名所に 🔴 を付ける。着いたときの自動スタンプを2回押さないため） */
  stamped: new Set<string>(),
  /** 「近くの食事」を押した名所（カフェ・レストランの一覧を、その名所の近くに切りかえる） */
  foodFocus: null as string | null,
  /** 「この近くの名所」を押した名所（近くの名所の一覧を、その名所から近い順に切りかえる） */
  nearFocus: null as string | null,
  /** 近くの名所の一覧に出す数（「もっと見る」で12ずつ増やす） */
  nearShow: 12,
  /** 歩ける範囲の外の名所も読んだか（「もっと見る」で1回だけ読む） */
  nearWide: false,
  /** スタンプを押した日（スタンプの印に出す） */
  stampDate: new Map<string, string>(),
  /** 次に名所の画面を出すとき、スタンプを押す動きを見せる名所 */
  stampAnim: null as string | null,
  /** テスト用の現在地（地図タップや meguriTest.setMe）を使っているとき。スタンプは画面に出すだけで、記録しない */
  testLoc: false,
  suggestTitle: null as api.Bilingual | null,
  /**
   * どこをめぐるか（①）：none＝まだ決めていない、nation＝全国から選ぶ（②に合う場所を人気の順に出す）、
   * place＝その地域の名所から始める（作品の場所から始めたときなど）、gps＝現在地から歩く、
   * exact＝選んだ駅・地名・名所から歩く（探した候補・名所の「ここから出発」・一覧から選んだとき）、
   * work＝スキップ（場所が分からない作品の舞台めぐり。②の作品の舞台から始める）
   */
  area: "none" as "none" | "nation" | "work" | "place" | "gps" | "exact",
  /** 必ず1番目に寄る名所（一覧から選んだ場所など） */
  firstId: null as string | null,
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

// ---- 名所の解説（区画のファイル）----
/** 区画を1つ読む（同じ区画を2回読まない）。名所を押したときに、その名所の入った区画だけを読む */
function loadCell(key: string): Promise<void> {
  if (state.cells.has(key) || !state.meta?.cells[key]) return Promise.resolve();
  let p = state.cellLoading.get(key);
  if (!p) {
    p = api.loadCell(key, state.meta.version).then((fc) => {
      state.cells.set(key, fc.features);
      for (const f of fc.features) {
        const [lon, lat] = f.geometry.coordinates;
        state.spots.set(f.properties.id, { ...f.properties, lat, lon });
      }
    }).finally(() => state.cellLoading.delete(key));
    state.cellLoading.set(key, p);
  }
  return p;
}

/** 地図の真ん中などから、いちばん近い出発地点の駅 */
function nearestStart(lat: number, lon: number) {
  const d = (s: { lat: number; lon: number }) => (s.lat - lat) ** 2 + ((s.lon - lon) * 0.82) ** 2;
  return [...(state.meta?.starts ?? [])].sort((a, b) => d(a) - d(b))[0];
}

function setMe(lat: number, lon: number) {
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
function gotStamp(id: string, pos?: { lat: number; lon: number }) {
  state.stamped.add(id);
  state.stampDate.set(id, new Date().toISOString());
  state.stampAnim = id;
  if (state.selected === id && !$("#panel-spot").hidden) renderSpot();
  else selectSpot(id, pos);
}

/** 名所の写真の上に押す、スタンプの印（赤い丸）。anim のときは、上から押し付ける動き */
function stampSeal(s: { name_ja: string; name_en: string | null; id: string }, anim: boolean) {
  const d = state.stampDate.get(s.id);
  const date = d ? new Date(d) : new Date();
  const name = nameOf(s);
  return `<div class="stamp-seal ${anim ? "anim" : ""}" aria-label="${esc(t("stampDone"))}">
    <span class="seal-top">めぐり</span>
    <span class="seal-name">${esc(name.length > 12 ? `${name.slice(0, 11)}…` : name)}</span>
    <span class="seal-date">${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()}</span>
  </div>${anim ? stampFx() : ""}`;
}

/** 押した瞬間の飾り：光る輪・インクのにじみ・紙ふぶき・「スタンプGET!」の帯 */
function stampFx() {
  const colors = ["#c8101a", "#ffd700", "#e5322f", "#f5c542", "#fff2b0", "#d4a017"];
  const bits = Array.from({ length: 22 }, (_, i) => {
    const a = (i / 22) * Math.PI * 2 + Math.random() * 0.3, d = 90 + Math.random() * 70;
    const star = i % 4 === 0;
    return `<span class="bit${star ? " star" : ""}" style="--c:${colors[i % colors.length]};--x:${Math.round(Math.cos(a) * d)}px;--y:${Math.round(Math.sin(a) * d)}px;--r:${Math.round(Math.random() * 720 - 360)}deg">${star ? "★" : ""}</span>`;
  }).join("");
  return `<div class="stamp-fx"><span class="ink"></span><span class="ring"></span><span class="ring r2"></span>${bits}</div>
    <div class="stamp-banner">🎉 ${esc(t("stampGet"))}</div>${confetti()}`;
}

/** 上から降る紙ふぶき（赤・金・白。金はつやのある色） */
function confetti() {
  const reds = ["#c8101a", "#e5322f", "#ff5a5f"], whites = ["#fffaf0", "#ffffff"];
  const pieces = Array.from({ length: 60 }, (_, i) => {
    const gold = i % 2 === 0;
    const c = gold ? "" : i % 5 === 1 ? whites[i % 2] : reds[i % 3];
    const st = [`--l:${Math.round(Math.random() * 100)}%`, `--w:${6 + Math.round(Math.random() * 6)}px`, `--d:${(2.2 + Math.random() * 1.6).toFixed(2)}s`,
      `--s:${(0.45 + Math.random() * 0.9).toFixed(2)}s`, `--sx:${Math.round(Math.random() * 50 - 25)}px`, `--r:${Math.round(Math.random() * 900 - 450)}deg`, c ? `--c:${c}` : ""].join(";");
    return `<i class="${gold ? "gold" : ""}" style="${st}"></i>`;
  }).join("");
  return `<div class="confetti">${pieces}</div>`;
}

/** 自動スタンプの距離（サーバーの決まりと同じ 50m） */
const AUTO_STAMP_M = 50;
const stamping = new Set<string>();
/**
 * 着いたら自動でスタンプ：作ったルートの名所に、現在地が 50m 以内まで近づいたら押す。
 * 現在地の誤差が大きいとき（100m より大きい）は押さない。押せたかどうかは、サーバーがもう一度距離を確かめる
 */
async function autoStamp() {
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

function startFeature(): GeoJSON.Feature {
  return { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [state.start.lon, state.start.lat] } };
}

/** 出発地点を決める。前のルートは消す（出発地点が変わると意味がなくなるので） */
/** 現在地から歩く。誤差が大きいとき（パソコンなど）は、ずれた場所から作らないで、駅名を入れてもらう */
const GPS_MAX_ERROR_M = 2000;
function useGpsStart(lat: number, lon: number, accuracy: number) {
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

/** 地名・駅・名所を探す：めぐりの名所（すぐ出る）と、住所・地名（OpenStreetMap）の両方から */
async function findPlaces(q: string) {
  const lang = getLang();
  const [mine, geo] = await Promise.all([api.search(q).catch(() => ({ results: [] })), q.length >= 2 ? api.geocode(q).catch(() => ({ results: [], error: "busy" })) : Promise.resolve({ results: [] })]);
  // 最初に出すのは名所3件と地名4件。「もっと見る」で、名所（検索で出る分まで）と地名のすべてを出す
  const mineAll = mine.results.map((x) => ({ name: lang === "en" ? x.name_en ?? x.name_ja : x.name_ja, detail: t(`kind_${x.kind}` as Key), lat: x.lat, lon: x.lon }));
  const geoAll = geo.results.map((x) => ({ name: x.name, detail: x.detail, lat: x.lat, lon: x.lon }));
  const all = [...mineAll, ...geoAll];
  const hits = [...mineAll.slice(0, 3), ...geoAll.slice(0, 4)];
  // 候補を選ばずにルートを作るときに使う1件：名前がぴったり合うもの → 地名の1番目 → めぐりの名所の1番目
  const best = all.find((x) => x.name === q) ?? (geo.results[0] ? all[mine.results.length] : all[0]);
  return { hits, all, best, credit: geo.results.length > 0 };
}
/** 欄に書いたまま、まだ候補を選んでいない言葉（画面を描き直しても消さない） */
let geoText = "";
/** ②（何を見たい）・③（何時間）を、自分で選んだか。選ぶまで次の問いとルートを作るボタンは押せない */
const chosen = { what: false, time: false };
const stepOk = () => ({ where: state.area !== "none", what: chosen.what, time: chosen.time });

function setStart(key: StartKey, lat: number, lon: number, name: api.Bilingual | null, fly = true, placeId?: string) {
  state.start = { key, lat, lon, name, placeId };
  (map.getSource("start") as GeoJSONSource | undefined)?.setData(startFeature());
  state.routes = []; state.routeNotice = null; state.routeEstimate = null; state.suggest = []; state.suggestTitle = null;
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

/** テスト用の項目は、手元で動かしているときか、アドレスに ?debug=1 を付けたときだけ出す */
const SHOW_DEV = import.meta.env.DEV || new URLSearchParams(location.search).has("debug");
// テスト用：手元か ?debug=1 のときだけ、現在地を数字で決められるようにする（自動スタンプの確かめに使う）
if (SHOW_DEV) (window as unknown as { meguriTest: unknown }).meguriTest = { setMe: (lat: number, lon: number) => setMe(lat, lon) };
function devLocButton() {
  if (!SHOW_DEV) return "";
  return `<button class="link dev" id="dev-loc" type="button">🧪 ${esc(state.devPick ? t("devLocOn") : t("devLoc"))}</button>`;
}
function bindDevLoc() {
  document.querySelectorAll<HTMLButtonElement>("#dev-loc").forEach((b) => b.addEventListener("click", () => {
    state.devPick = !state.devPick; renderAll(); if (state.devPick) toast(t("devLocOn"));
  }));
}

// ---- スポット ----
/**
 * スポットを開く。まだ読んでいない区画のスポット（検索・ルート・スタンプから開いたとき）は、
 * 位置から区画を決めて、その区画を読んでから開く
 */
// ---- ユーザーが登録した聖地 ----
const USER_SPOT_ZOOM = 11;
let userSeq = 0;
async function refreshUserSpots() {
  const src = map.getSource("user-spots") as GeoJSONSource | undefined;
  if (!src) return;
  if (map.getZoom() < USER_SPOT_ZOOM) { src.setData({ type: "FeatureCollection", features: [] }); return; }
  const b = map.getBounds();
  const seq = ++userSeq;
  try {
    const { spots } = await api.userSpots([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], api.deviceId());
    if (seq !== userSeq) return;
    state.userSpots = new Map(spots.map((x) => [x.id, x]));
    src.setData({ type: "FeatureCollection", features: spots.map((x) => ({ type: "Feature" as const, properties: { id: x.id, wd: x.source === "wikidata" ? 1 : 0 }, geometry: { type: "Point" as const, coordinates: [x.lon, x.lat] } })) });
  } catch { /* 出せなくても、ほかの地図は使える */ }
}
function selectUserSpot(id: number) {
  const u = state.userSpots.get(id);
  if (!u) return;
  state.selected = null; state.selectedUser = id; state.registering = false;
  const wide = window.innerWidth >= 820;
  map.easeTo({ center: [u.lon, u.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 600, offset: wide ? [190, 0] : [0, -window.innerHeight * 0.22] });
  showTab("spot");
  renderSpot();
}
const metersTo = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const p = Math.PI / 180;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.sin((b.lat - a.lat) * p / 2) ** 2 + Math.cos(a.lat * p) * Math.cos(b.lat * p) * Math.sin((b.lon - a.lon) * p / 2) ** 2));
};
/** 名所の画面を閉じて、はじめの画面に戻る */
function closeSpot() {
  state.selected = null; state.selectedUser = null; state.registering = false;
  renderSpot();
}
function renderUserSpot(el: HTMLElement, u: api.UserSpot) {
  const wd = u.source === "wikidata";
  const near = state.me ? metersTo(state.me, u) <= 100 : false;
  el.innerHTML = `
    <button class="close-btn" id="spot-close" type="button" aria-label="${esc(t("close"))}">✕ ${esc(t("close"))}</button>
    <div class="spot-head">
      <span class="kind" style="background:${wd ? "#7b4fd6" : "#e0457b"}">★ ${esc(t(wd ? "wd_label" : "us_label"))}</span>
      <h2>${esc(u.name)}</h2>
      <div class="muted">${esc(u.work_name)}${u.episode ? `・${esc(u.episode)}` : ""}</div>
    </div>
    ${wd ? `<p class="text">${esc(t("wd_note"))}</p>
      <p class="sources">${esc(t("sources"))}：<a href="https://www.wikidata.org/wiki/${esc(u.work_key)}" target="_blank" rel="noopener">Wikidata（${esc(u.work_name)}）</a>${u.place_qid ? ` ・ <a href="https://www.wikidata.org/wiki/${esc(u.place_qid)}" target="_blank" rel="noopener">Wikidata（${esc(u.name)}）</a>` : ""}</p>`
      : `<p class="notice">${esc(t("us_note"))}</p>`}
    ${u.here ? `<p><b>${u.here}</b> ${esc(t("us_here"))}</p>` : ""}
    ${u.mine ? `<p class="muted">${esc(t("us_mine"))}</p>`
      : u.my_vote ? `<p class="muted">${esc(t("us_voted"))}</p>`
      : `<div class="actions">
          <button class="btn primary" id="us-yes" type="button" ${near ? "" : "disabled"}>👍 ${esc(t("us_yes"))}</button>
          <button class="btn ghost" id="us-no" type="button" ${near ? "" : "disabled"}>👎 ${esc(t("us_no"))}</button>
        </div>${near ? "" : `<p class="muted small">${esc(t("us_onlyNear"))}</p>`}`}
    <details class="facts"><summary>${esc(t("us_report"))}</summary>
      <div class="chips">${["private", "forbidden", "wrong", "bad_name"].map((r) => `<button class="chip" type="button" data-reason="${r}">${esc(t(`us_r_${r}` as Key))}</button>`).join("")}</div>
    </details>
    ${devLocButton()}`;
  const vote = async (v: "here" | "not") => {
    if (!state.me) return;
    try {
      const r = await api.voteUserSpot(u.id, { deviceId: api.deviceId(), vote: v, lat: state.me.lat, lon: state.me.lon });
      if (r.ok === false && r.distanceM != null) { toast(t("us_far").replace("{d}", String(r.distanceM))); return; }
      if (r.error) { toast(t("error")); return; }
      toast(t("us_voted"));
      if (r.hidden) state.selectedUser = null;
      await refreshUserSpots();
      renderSpot();
    } catch { toast(t("error")); }
  };
  document.querySelector("#us-yes")?.addEventListener("click", () => vote("here"));
  $("#spot-close").addEventListener("click", closeSpot);
  document.querySelector("#us-no")?.addEventListener("click", () => vote("not"));
  el.querySelectorAll<HTMLButtonElement>("[data-reason]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api.reportUserSpot(u.id, b.dataset.reason!);
      toast(t("us_reported"));
      state.selectedUser = null;
      await refreshUserSpots();
      renderSpot();
    } catch { toast(t("error")); }
  }));
  bindDevLoc();
}
/** 登録できる作品の一覧（はじめて開いたときに読む） */
let seichiWorks: api.SeichiWork[] | null = null;
const normW = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s!！?？☆★△・:：〜~\-ー'"「」『』()（）]/g, "");
function renderRegister(el: HTMLElement) {
  const me = state.me;
  el.innerHTML = `<h3>${esc(t("us_addTitle"))}</h3>
    ${!me ? `<p class="notice">${esc(t("us_needGps"))}</p><button class="btn primary wide" id="us-gps" type="button">📍 ${esc(t("us_useGps"))}</button>`
    : `<form id="us-form" class="route-form">
      <p class="muted small">📍 ${me.lat.toFixed(5)}, ${me.lon.toFixed(5)}</p>
      <label>${esc(t("us_work"))}</label>
      <input id="us-work-q" type="search" maxlength="60" placeholder="${esc(t("us_workHint"))}" autocomplete="off"/>
      <input type="hidden" name="workKey"/>
      <div id="us-work-hits"></div>
      <label>${esc(t("us_name"))}<input name="name" maxlength="40" required placeholder="${esc(t("us_nameHint"))}"/></label>
      <label>${esc(t("us_ep"))}<input name="episode" maxlength="20" placeholder="${esc(t("us_epHint"))}"/></label>
      <p class="notice small">${esc(t("us_rules"))}</p>
      <button class="btn primary wide" type="submit">${esc(t("us_send"))}</button>
    </form>`}
    <button class="btn ghost wide" id="us-cancel" type="button">${esc(t("us_cancel"))}</button>
    ${devLocButton()}`;
  bindDevLoc();
  $("#us-cancel").addEventListener("click", () => { state.registering = false; renderSpot(); });
  document.querySelector("#us-gps")?.addEventListener("click", () => geolocate.trigger());
  const f = document.querySelector("#us-form") as HTMLFormElement | null;
  if (!f || !me) return;
  const q = $("#us-work-q") as HTMLInputElement;
  const hits = $("#us-work-hits");
  const show = async () => {
    seichiWorks ??= (await api.seichiWorks().catch(() => ({ works: [] }))).works;
    const n = normW(q.value);
    (f.querySelector("input[name=workKey]") as HTMLInputElement).value = "";
    if (!n) { hits.innerHTML = ""; return; }
    const list = seichiWorks.filter((w) => [w.ja, ...(w.a ?? [])].some((x) => normW(x).includes(n)) || w.y.replace(/\s/g, "").includes(n)).slice(0, 8);
    hits.innerHTML = list.length ? list.map((w) => `<button class="geo-hit" type="button" data-k="${esc(w.k)}"><b>${esc(w.ja)}</b></button>`).join("") : `<p class="muted small">${esc(t("us_workNone"))}</p>`;
    hits.querySelectorAll<HTMLButtonElement>(".geo-hit").forEach((b) => b.addEventListener("click", () => {
      const w = seichiWorks!.find((x) => x.k === b.dataset.k)!;
      (f.querySelector("input[name=workKey]") as HTMLInputElement).value = w.k;
      q.value = w.ja;
      hits.innerHTML = "";
    }));
  };
  q.addEventListener("input", show);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    const workKey = String(fd.get("workKey") ?? "");
    if (!workKey) { toast(t("us_workNone")); q.focus(); return; }
    try {
      const r = await api.addUserSpot({ deviceId: api.deviceId(), workKey, name: String(fd.get("name") ?? ""), episode: String(fd.get("episode") ?? "") || undefined, lat: me.lat, lon: me.lon });
      if (r.ok) {
        toast(t("us_done"));
        state.registering = false;
        await refreshUserSpots();
        if (r.id) selectUserSpot(r.id); else renderSpot();
      } else if (r.already) { toast(t("us_dup")); await refreshUserSpots(); selectUserSpot(r.already); }
      else toast(t(r.error === "limit" ? "us_limit" : r.error === "name" ? "us_badName" : r.error === "work" ? "us_workNone" : "error"));
    } catch { toast(t("error")); }
  });
}

async function selectSpot(id: string, pos?: { lat: number; lon: number }, cell?: string) {
  if (!state.spots.has(id) && (pos || cell) && state.meta) {
    try { await loadCell(cell ?? cellKey(pos!.lat, pos!.lon, state.meta.cell)); } catch { toast(t("error")); return; }
  }
  const s = state.spots.get(id);
  if (!s) return;
  state.selected = id; state.selectedUser = null; state.registering = false;
  // スマホでは下にパネルがあるので、スポットが見える位置（画面の上寄り）に動かす
  const wide = window.innerWidth >= 820;
  map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 600,
    offset: wide ? [190, 0] : [0, -window.innerHeight * 0.22] });
  showTab("spot");
  renderSpot();
}

function renderSpot() {
  const el = $("#panel-spot");
  if (state.registering) { renderRegister(el); return; }
  const u = !state.selected && state.selectedUser != null ? state.userSpots.get(state.selectedUser) : null;
  if (u) { renderUserSpot(el, u); return; }
  const s = state.selected ? state.spots.get(state.selected) : null;
  if (!s) {
    el.innerHTML = `<h3 class="home-title">${esc(t("home_title"))}</h3>
      <p class="home-map">🗺 ${esc(t("home_map"))}</p>
      <button class="btn primary wide" id="home-route" type="button">🚶 ${esc(t("home_route"))}</button>
      <button class="btn ghost wide" id="us-add" type="button">★ ${esc(t("us_add"))}</button>
      <button class="btn ghost wide" id="home-stamps" type="button">🔴 ${esc(t("home_stamps"))}</button>${devLocButton()}`;
    $("#us-add").addEventListener("click", () => { state.registering = true; state.selectedUser = null; renderSpot(); });
    $("#home-route").addEventListener("click", () => showTab("route"));
    $("#home-stamps").addEventListener("click", () => showTab("stamps"));
    bindDevLoc(); return;
  }
  const lang = getLang();
  const isHidden = state.hidden.has(`${s.id}:${lang}`);
  const text = lang === "en" ? s.text_en : s.text_ja;
  // 作品名は固有の名前なので、英語名がなければ日本語名のまま出す（ほかの事実は英語名があるものだけ）
  const factLabel = (f: (typeof s.facts)[number]) => (lang === "en" ? f.en ?? (f.prop.startsWith("work_") ? f.ja : null) : f.ja);
  const facts = s.facts.filter((f) => factLabel(f));
  const wiki = lang === "en" && s.enwiki ? s.enwiki : s.jawiki;
  const wpText = isHidden ? null : lang === "en" ? (s.enwiki ? s.wp_en : null) : s.wp_ja;
  const stamped = state.stamped.has(s.id);
  const anim = state.stampAnim === s.id;
  state.stampAnim = null;
  el.innerHTML = `
    <button class="close-btn" id="spot-close" type="button" aria-label="${esc(t("close"))}">✕ ${esc(t("close"))}</button>
    <div class="stamp-host">
    ${stamped ? stampSeal(s, anim) : ""}
    <div class="spot-head">
      <span class="kind" style="background:${KIND_COLOR[s.kind] ?? "#546e7a"}">${esc(t(`kind_${s.kind}` as Key))}</span>
      <h2>${esc(nameOf(s))}</h2>
      ${lang === "en" ? `<div class="muted">${esc(s.name_ja)}</div>` : s.name_en ? `<div class="muted">${esc(s.name_en)}</div>` : ""}
    </div>
    ${s.image ? `<figure class="photo"><img src="${esc(safeUrl(s.image.thumb))}" alt="${esc(nameOf(s))}" loading="lazy" referrerpolicy="no-referrer"/>
      <figcaption>${esc(t("photo"))}：<a href="${esc(safeUrl(s.image.page))}" target="_blank" rel="noopener">${esc(s.image.artist)}</a>（${s.image.licenseUrl ? `<a href="${esc(safeUrl(s.image.licenseUrl))}" target="_blank" rel="noopener">${esc(s.image.license)}</a>` : esc(s.image.license)}）Wikimedia Commons</figcaption></figure>` : ""}
    </div>
    ${isHidden ? `<p class="notice">${esc(t("hiddenText"))}</p>` : text ? `<p class="text">${esc(text)}</p><p class="how">${esc(t("howMade"))}</p>` : `<p class="muted">${esc(t("noText"))}</p>`}
    ${wpText ? `<blockquote class="wp"><p>${esc(wpText)}</p><footer>${esc(t("wpFrom"))} <a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipedia</a>（<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.ja" target="_blank" rel="noopener">CC BY-SA 4.0</a>）</footer></blockquote>` : ""}
    ${s.website || s.hours || s.fee ? `<dl class="info">
      ${s.website ? `<dt>${esc(t("website"))}</dt><dd><a href="${esc(safeUrl(s.website))}" target="_blank" rel="noopener">${esc(s.website.replace(/^https?:\/\//, "").replace(/\/$/, "").slice(0, 40))}</a></dd>` : ""}
      ${s.hours ? `<dt>${esc(t("hours"))}</dt><dd>${esc(hoursText(s.hours))}</dd>` : ""}
      ${s.fee ? `<dt>${esc(t("fee"))}</dt><dd>${esc(t(s.fee === "yes" ? "feeYes" : "feeNo"))}</dd>` : ""}
      </dl>${s.hours || s.fee ? `<p class="how">${esc(t("osmInfoNote"))}${s.checked ? `（${esc(t("checkedOn"))} ${esc(s.checked)}）` : ""}</p>` : ""}` : ""}
    <p class="near"><a href="${esc(foodLink(s.lat, s.lon))}" target="_blank" rel="noopener">🍴 ${esc(t("findFood"))}</a></p>
    <div class="actions">
      ${stamped ? `<button class="btn" id="btn-checkin" type="button" disabled>✅ ${esc(t("stampDone"))}</button>` : `<button class="btn primary" id="btn-checkin" type="button">🔴 ${esc(t("checkin"))}</button>`}
      <button class="btn ghost" id="btn-start-here" type="button">🚩 ${esc(t("startHere"))}</button>
      ${isHidden ? "" : `<button class="btn ghost" id="btn-report" type="button">${esc(t("report"))}</button>`}
    </div>
    ${stamped ? "" : `<p class="how">${esc(t("stampAutoHint"))}</p>`}
    ${facts.length && !isHidden ? `<details class="facts"><summary>${esc(t("facts"))}</summary><dl>${facts.map((f) => `
      <dt>${esc(t(`prop_${f.prop}` as Key))}</dt><dd>${esc(factLabel(f) ?? "")}${f.url
        ? ` <a class="ref-link" href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener noreferrer">${esc(t(/^https:\/\/www\.wikidata\.org\//.test(f.url) ? "wikidataSource" : "officialSource"))}</a>`
        : f.ref ? ` <span class="ref" title="${esc(t("refMark"))}">✓</span>` : ""}</dd>`).join("")}</dl></details>` : ""}
    <p class="sources">${esc(t("sources"))}：<a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipedia</a> ・ <a href="${esc(s.wikidata)}" target="_blank" rel="noopener">Wikidata</a></p>
    ${devLocButton()}`;
  $("#btn-checkin").addEventListener("click", () => doCheckin(s.id));
  // スタンプを押した瞬間は、携帯を短くふるわせる
  if (anim) navigator.vibrate?.([30, 60, 120]);
  $("#spot-close").addEventListener("click", closeSpot);
  $("#btn-start-here").addEventListener("click", () => {
    // このスポットを出発地点にして、すぐにルートを作る
    setStart("spot", s.lat, s.lon, { ja: s.name_ja, en: s.name_en ?? s.name_ja }, false, s.id);
    state.area = "exact";
    geoText = "";
    showTab("route");
    renderRoute();
    // ②③がもう決まっていれば、すぐに作る。まだなら、②③を選ぶ画面を開いたままにする
    if (chosen.what && chosen.time) doPlan($("#route-form") as HTMLFormElement);
  });
  document.querySelector("#btn-report")?.addEventListener("click", () => doReport(s.id));
  bindDevLoc();
}

async function doCheckin(placeId: string) {
  if (!state.me) { toast(t("needLocation")); geolocate.trigger(); return; }
  if (state.testLoc) {
    const s = state.spots.get(placeId);
    if (s && metersTo(state.me, s) > AUTO_STAMP_M) { toast(t("stampFar", { d: Math.round(metersTo(state.me, s)), r: AUTO_STAMP_M })); return; }
    toast(t("stampTest", { name: s ? nameOf(s) : "" })); gotStamp(placeId); return;
  }
  try {
    const r = await api.checkin({ deviceId: api.deviceId(), placeId, lat: state.me.lat, lon: state.me.lon });
    if (r.error) toast(r.error);
    else if (!r.ok) toast(t("stampFar", { d: r.distanceM, r: r.radiusM }));
    else if (!r.already) gotStamp(placeId);
    else { state.stamped.add(placeId); toast(t("stampAlready")); renderSpot(); }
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
const form = { theme: "", work: "", minutes: 180, pace: "normal", avoidCrowds: false };
/** 選べるテーマ（データで実際に対応できるものだけ）。value は API が読み取る言葉 */
/** 「tag:」で始まる値は、事実（Wikidata）から決まるテーマ（API の TAG_THEMES） */
const THEME_GROUPS: Array<{ group: Key | null; items: Array<{ value: string; label: Key }> }> = [
  { group: null, items: [{ value: "", label: "theme_any" }] },
  { group: "themeGroup_kind", items: [
    { value: "神社", label: "theme_shrine" },
    { value: "お寺", label: "theme_temple" },
    { value: "美術館", label: "theme_museum" },
    { value: "tag:indoor", label: "theme_indoor" },
    { value: "tag:onsen", label: "theme_onsen" },
  ] },
  { group: "themeGroup_famous", items: [
    { value: "tag:sekai_isan", label: "theme_sekai_isan" },
    { value: "tag:meijo100", label: "theme_meijo100" },
    { value: "tag:meijo100_zoku", label: "theme_meijo100_zoku" },
    { value: "tag:rekishikoen100", label: "theme_rekishikoen100" },
  ] },
  { group: "themeGroup_season", items: [
    { value: "tag:sakura100", label: "theme_sakura100" },
    { value: "tag:meisui100", label: "theme_meisui100" },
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
/**
 * そのテーマに合うスポットが、対応している地域に何か所あるか（meta.json の数）。
 * 少ないテーマは、ルートにならないので出さない
 */
const MIN_THEME_SPOTS = 4;
const KIND_OF_THEME: Record<string, string> = { "神社": "shrine", "お寺": "temple", "美術館": "museum" };
function themeCount(value: string): number {
  const m = state.meta;
  if (!m || !value || value === "歴史") return Infinity;
  if (value.startsWith("tag:")) return m.tags[value.slice(4)] ?? 0;
  return m.kinds[KIND_OF_THEME[value]] ?? 0;
}
const themeOption = (th: { value: string; label: Key }) =>
  `<option value="${th.value}" ${th.value === form.theme ? "selected" : ""}>${esc(t(th.label))}</option>`;

/**
 * 作品のテーマは、配っているスポットのデータ（公式ページで確かめた事実だけが入っている）から作る。
 * ルートにならないので、3か所以上あるものだけを選べるようにする
 */
const MIN_WORK_SPOTS = 3;
const WORK_TYPES = ["anime", "game", "film", "drama", "movie", "literature", "stage"] as const;
/** スキップのときの作品の一覧（種類ごと。舞台の数つき）。選ぶと作品名として使う */
function workPickOptions(): string {
  const lang = getLang();
  const groups = WORK_TYPES.map((type) => {
    const ws = (state.meta?.works ?? []).filter((w) => w.type === type && w.n >= 1).sort((a, b) => b.n - a.n);
    if (!ws.length) return "";
    return `<optgroup label="${esc(t(`theme_${type}_all` as Key))}">${ws.map((w) => `<option value="${esc(w.ja)}" ${w.ja === form.work ? "selected" : ""}>${esc((lang === "en" ? w.en : null) ?? w.ja)}（${w.n}）</option>`).join("")}</optgroup>`;
  }).join("");
  return `<option value="">${esc(t("workPickNone"))}</option>${groups}`;
}

function workThemeOptions(): string {
  // 作品ごと・種類ごとの数は、倉庫全体から数えたもの（meta.json）を使う。見ている範囲だけでは数えない
  const byWork = new Map((state.meta?.works ?? []).map((w) => [w.key, w]));
  const byType = new Map(WORK_TYPES.map((k) => [k, state.meta?.tags[k] ?? 0]));
  const lang = getLang();
  const groups: string[] = [];
  for (const type of WORK_TYPES) {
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

/** よく使うテーマ（押すだけで選べるボタン）。ほかは「ほかのテーマ」の一覧から */
const QUICK_THEMES: Array<{ value: string; label: Key }> = [
  { value: "", label: "chip_any" }, { value: "お寺", label: "chip_temple" }, { value: "神社", label: "chip_shrine" },
  { value: "tag:sekai_isan", label: "chip_sekai" }, { value: "tag:meijo100", label: "chip_castle" }, { value: "tag:sakura100", label: "chip_sakura" },
  { value: "tag:onsen", label: "chip_onsen" }, { value: "tag:indoor", label: "chip_rain" },
];
const TIME_CHOICES = [60, 120, 180, 240, 360];
/** いま選んでいるテーマの名前（条件のまとめに出す） */
function themeLabel(value: string): string {
  const q = QUICK_THEMES.find((x) => x.value === value);
  if (q) return t(q.label);
  for (const g of THEME_GROUPS) for (const it of g.items) if (it.value === value) return t(it.label);
  const w = value.startsWith("tag:work:") ? state.meta?.works.find((x) => `tag:work:${x.key}` === value) : null;
  if (w) return (getLang() === "en" ? w.en : null) ?? w.ja;
  if (value.startsWith("tag:")) { const k = `theme_${value.slice(4)}_all`; return t(k as Key); }
  return value;
}
/** 「どこをめぐる？」の今の答え（地図の場所なら、地図の真ん中にいちばん近い駅の名前で出す） */
function areaLabel(): string {
  const lang = getLang();
  // まだ決めていない：欄に書いているときは「候補から選んで」と案内する（書いただけでは決まらない）
  if (state.area === "none") return geoText.trim() ? t("area_pickHint") : t("area_none");
  if (state.area === "nation") return t("area_nation");
  if (state.area === "work") return t("area_work");
  if (state.area === "gps") return t("area_gps");
  if (state.area === "exact" && !state.firstId && state.start.name) return `${state.start.name[lang]}${t("walkFrom")}`;
  return state.start.name ? `${state.start.name[lang]}${state.area === "place" ? t("around") : ""}` : t("area_none");
}
function timeLabel(m: number) { return getLang() === "en" ? `${m / 60}h` : `${m / 60}時間`; }

function renderRoute() {
  const el = $("#panel-route");
  const lang = getLang();
  const r = state.routes[state.activeRoute];
  const done = state.routes.length > 0;
  const summary = `${form.work ? `「${form.work}」` : themeLabel(form.theme)}・${timeLabel(form.minutes)}・${areaLabel()}`;
  const moreSelected = !QUICK_THEMES.some((x) => x.value === form.theme);
  const ok = stepOk();
  el.innerHTML = `
    <details class="cond" ${done ? "" : "open"}>
      <summary>${done ? `<span class="cond-sum">${esc(summary)}</span><span class="cond-edit">${esc(t("changeCond"))}</span>` : `<b>${esc(t("makeTitle"))}</b>`}</summary>
    <form id="route-form" class="route-form">
      <h3 class="q">${esc(t("q_where"))}</h3>
      <div class="chips">
        <button type="button" class="chip ${state.area === "gps" ? "on" : ""}" data-area="gps">📍 ${esc(t("area_gps"))}</button>
        <button type="button" class="chip ${state.area === "nation" ? "on" : ""}" data-area="nation">🗾 ${esc(t("area_nationChip"))}</button>
        <button type="button" class="chip ${state.area === "work" ? "on" : ""}" data-area="work">⏭ ${esc(t("area_workChip"))}</button>
      </div>
      <div class="geo-row"><input id="geo-q" type="search" maxlength="80" value="${esc(geoText)}" placeholder="${esc(t("areaHint"))}"/><button class="btn ghost" id="geo-btn" type="button">${esc(t("geoSearch"))}</button></div>
      <div id="geo-results"></div>
      <p class="area-now">${esc(t("area_now"))}<b id="area-label">${esc(areaLabel())}</b></p>

      <fieldset class="step" id="step-what" ${ok.where ? "" : "disabled"}>
      <h3 class="q">${esc(t("q_what"))}</h3>
      <p class="step-lock" ${ok.where ? "hidden" : ""}>${esc(t("lock_where"))}</p>
      <input type="hidden" name="theme" value="${esc(form.theme)}"/>
      ${state.area === "work" ? `<p class="muted small">${esc(t("workPickHint"))}</p><select id="work-pick">${workPickOptions()}</select>` : ""}
      <div ${state.area === "work" ? "hidden" : ""}>
      <div class="chips">${QUICK_THEMES.filter((x) => themeCount(x.value) >= MIN_THEME_SPOTS).map((x) =>
        `<button type="button" class="chip ${chosen.what && !form.work && x.value === form.theme ? "on" : ""}" data-theme="${esc(x.value)}">${esc(t(x.label))}</button>`).join("")}</div>
      <details class="more" ${chosen.what && moreSelected && !form.work ? "open" : ""}><summary>${esc(t("moreThemes"))}</summary>
        <select id="theme-more"><option value="">—</option>${THEME_GROUPS.map((g) => {
          const items = g.items.filter((x) => x.value && !QUICK_THEMES.some((q) => q.value === x.value) && themeCount(x.value) >= MIN_THEME_SPOTS);
          if (!items.length) return "";
          return g.group ? `<optgroup label="${esc(t(g.group))}">${items.map(themeOption).join("")}</optgroup>` : items.map(themeOption).join("");
        }).join("")}${workThemeOptions()}</select>
      </details>
      </div>
      <input name="work" type="search" maxlength="60" value="${esc(form.work)}" placeholder="${esc(t("workNameHint2"))}"/>
      </fieldset>

      <fieldset class="step" id="step-time" ${ok.where && ok.what ? "" : "disabled"}>
      <h3 class="q">${esc(t("q_time"))}</h3>
      <p class="step-lock" id="lock-time" ${ok.where && ok.what ? "hidden" : ""}>${esc(t(ok.where ? "lock_what" : "lock_where"))}</p>
      <input type="hidden" name="minutes" value="${form.minutes}"/>
      <div class="chips">${TIME_CHOICES.map((m) => `<button type="button" class="chip ${chosen.time && m === form.minutes ? "on" : ""}" data-min="${m}">${esc(timeLabel(m))}</button>`).join("")}</div>
      <details class="more"><summary>${esc(t("detailSettings"))}</summary>
        <label>${esc(t("pace"))}<select name="pace">${["slow", "normal", "fast"].map((p) =>
          `<option value="${p}" ${p === form.pace ? "selected" : ""}>${esc(t(`pace_${p}` as Key))}</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" name="avoidCrowds" ${form.avoidCrowds ? "checked" : ""}/> ${esc(t("avoidCrowds"))}</label>
      </details>
      </fieldset>
      <button class="btn primary wide" type="submit" ${ok.where && ok.what && ok.time ? "" : "disabled"}>${esc(t("makeRoute"))}</button>
      <p class="muted small make-note">${esc(t(state.area === "nation" && !form.work ? "makeRouteNoteNation" : "makeRouteNote"))}</p>
    </form>
    </details>
    ${state.routeNotice ? `<p class="notice">${esc(state.routeNotice[lang])}</p>` : ""}
    ${state.suggest.length ? `<div class="suggest">${state.suggestTitle ? `<p class="muted small">${esc(state.suggestTitle[lang])}</p>` : ""}${state.suggest.map((x, i) => `<button class="geo-hit sug" type="button" data-i="${i}"><b>📍 ${esc(lang === "en" ? x.name_en ?? x.name_ja : x.name_ja)}</b><small>${esc(x.km != null ? `${t("suggestFrom")} ${x.km}km` : t("suggestHere"))}</small></button>`).join("")}</div>` : ""}
    ${done ? `
      <button class="btn ghost wide" id="route-reset" type="button">↺ ${esc(t("resetRoute"))}</button>
      <div class="route-tabs" id="route-result">${state.routes.map((x, i) => `<button class="route-tab ${i === state.activeRoute ? "active" : ""}" data-i="${i}" style="--c:${ROUTE_COLOR[x.variant]}" type="button">${esc(x.title[lang])}<small>${x.stops.length}${lang === "en" ? " stops" : "か所"}・${fmtMin(x.totalMin)}</small></button>`).join("")}</div>
      ${r ? `<div class="route-detail">
        <p class="text">${esc(r.story[lang])}</p>
        ${r.legs[0]?.walkMin > 0 && state.start.name ? `<p class="start-row">🚩 ${esc(t("startLabel"))}：<b>${esc(state.start.name[lang])}</b></p>` : ""}
        <ol class="stops">${r.stops.map((s, i) => `
          <li>${r.legs[i].walkMin > 0 ? `<span class="leg">🚶 ${esc(t("walk"))} ${r.legs[i].walkMin}${esc(t("minutes"))}</span>`
            // 歩く時間が0分：1番目なら出発地点そのもの。途中なら、前の名所のすぐ隣（「ここから出発」と出すと、途中から始まるように見える）
            : i === 0 ? `<span class="leg">🚩 ${esc(t("startHereLabel"))}</span>` : `<span class="leg">🚶 ${esc(t("nextDoor"))}</span>`}
            <div class="stop-row"><span class="num" style="--c:${ROUTE_COLOR[r.variant]}">${i + 1}</span><button class="stop" data-id="${s.id}" type="button"><b>${isFood(s.id) ? (s.kind === "cafe" ? "☕ " : "🍽 ") : ""}${esc(nameOf(s))}${state.stamped.has(s.id) ? ` <span class="mini-seal" title="${esc(t("stampDone"))}">${esc(t("sealMark"))}</span>` : ""}</b>
            <small>${esc(t("arrive"))} +${fmtMin(s.arriveMin)} ・ ${esc(t("stay"))} ${s.stayMin}${esc(t("minutes"))}</small>
            <span class="see-more">${esc(t(isFood(s.id) ? "seeOnMap" : "seeDetail"))} ›</span></button>
            ${r.stops.length > 1 ? `<button class="remove-stop" data-id="${s.id}" type="button" aria-label="${esc(t("removeStop"))}">✕<span>${esc(t("removeStop"))}</span></button>` : ""}</div>
            ${isFood(s.id) ? "" : `<div class="stop-links">
              <button class="mini-jump near-jump" data-id="${s.id}" type="button">📍 ${esc(t("nearShort"))} ↓</button>
              <button class="mini-jump food-jump" data-id="${s.id}" type="button">🍴 ${esc(t("foodShort"))} ↓</button></div>`}</li>`).join("")}</ol>
        ${jumpBarHtml(r)}
        ${realWalk.has(r)
          ? `<p class="muted small">🚶 ${esc(t("walkReal"))} <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">${esc(t("fixMap"))}</a></p>`
          : `<p class="muted small">⚠ ${esc(state.routeEstimate?.[lang] ?? "")}</p>`}
        <a class="btn ghost wide" target="_blank" rel="noopener" href="${esc(mapsLink(r))}">${esc(t("openMaps"))}</a>
        ${form.work && r.stops.length < 3 ? `<button class="btn ghost wide" id="btn-addnear" type="button">➕ ${esc(t("addNearby"))}</button>` : ""}
        ${stopsNearHtml(r)}
        ${nearbyHtml(r)}
        ${foodNearHtml(r)}
      </div>` : ""}` : ""}`;
  const f = $("#route-form") as HTMLFormElement;
  const setHidden = (name: string, v: string) => ((f.querySelector(`input[name=${name}]`) as HTMLInputElement).value = v);
  f.addEventListener("submit", (e) => { e.preventDefault(); doPlan(f); });
  // どこをめぐる？
  f.querySelectorAll<HTMLButtonElement>("[data-area]").forEach((b) => b.addEventListener("click", () => {
    saveForm(f);
    geoText = "";
    if (b.dataset.area === "nation") { state.area = "nation"; state.firstId = null; renderRoute(); return; }
    // スキップ：場所は選ばず、②の作品の舞台から始める（②は作品名だけ）
    if (b.dataset.area === "work") { state.area = "work"; state.firstId = null; form.theme = ""; chosen.what = !!form.work; renderRoute(); return; }
    // 現在地：すでに GPS を追っているなら、その現在地を使う（ボタンを押すと追跡が止まってしまうので）
    const watching = (geolocate as unknown as { _watchState?: string })._watchState !== "OFF";
    if (watching && state.me && !state.manualStart) { useGpsStart(state.me.lat, state.me.lon, state.meAcc); return; }
    state.waitGpsStart = true; geolocate.trigger();
  }));
  // 何を見たい？
  f.querySelectorAll<HTMLButtonElement>("[data-theme]").forEach((b) => b.addEventListener("click", () => {
    setHidden("theme", b.dataset.theme ?? ""); (f.querySelector("input[name=work]") as HTMLInputElement).value = "";
    chosen.what = true;
    saveForm(f); renderRoute();
  }));
  ($("#theme-more") as HTMLSelectElement).value = chosen.what && moreSelected ? form.theme : "";
  ($("#theme-more") as HTMLSelectElement).addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value;
    setHidden("theme", v); (f.querySelector("input[name=work]") as HTMLInputElement).value = "";
    chosen.what = v !== "";
    saveForm(f); renderRoute();
  });
  // スキップのとき：作品の一覧から選ぶと、作品名の欄に入る（②が決まる）
  document.querySelector<HTMLSelectElement>("#work-pick")?.addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value;
    if (!v) return;
    (f.querySelector("input[name=work]") as HTMLInputElement).value = v;
    chosen.what = true;
    saveForm(f); renderRoute();
  });
  // 作品名を書いたら、②は決まり（書いているあいだは描き直さず、次の問いとボタンだけ押せるようにする）
  (f.querySelector("input[name=work]") as HTMLInputElement).addEventListener("input", (e) => {
    const has = (e.target as HTMLInputElement).value.trim() !== "";
    if (has) { chosen.what = true; f.querySelectorAll("[data-theme]").forEach((b) => b.classList.remove("on")); }
    const o = stepOk();
    ($("#step-time") as HTMLFieldSetElement).disabled = !(o.where && o.what);
    ($("#lock-time") as HTMLElement).hidden = o.where && o.what;
    (f.querySelector("button[type=submit]") as HTMLButtonElement).disabled = !(o.where && o.what && o.time);
  });
  // 何時間？
  f.querySelectorAll<HTMLButtonElement>("[data-min]").forEach((b) => b.addEventListener("click", () => { setHidden("minutes", b.dataset.min!); chosen.time = true; saveForm(f); renderRoute(); }));
  // 地名・駅・名所で探す：めぐりの名所（すぐ出る）と、住所・地名（OpenStreetMap）の両方から
  const geoRun = async () => {
    const q = ($("#geo-q") as HTMLInputElement).value.trim();
    const box = $("#geo-results");
    if (q.length < 1) return;
    saveForm(f);
    box.innerHTML = `<p class="muted small">${esc(t("making"))}</p>`;
    try {
      const { hits, all, credit } = await findPlaces(q);
      let more = false;
      // 「もっと見る」を押すと、名所と地名の候補をすべて出す（押すまでは7件）
      const draw = () => {
        const list = more ? all : hits;
        const left = all.length - hits.length;
        box.innerHTML = list.length
          ? list.map((x, i) => `<button class="geo-hit" type="button" data-i="${i}"><b>${esc(x.name)}</b><small>${esc(x.detail)}</small></button>`).join("")
            + (!more && left > 0 ? `<button class="link more-hits" type="button">${esc(t("showMore", { n: left }))}</button>` : "")
            + (credit ? `<p class="muted small">${esc(t("geoCredit2"))}</p>` : "")
          : `<p class="muted small">${esc(t("geoNone"))}</p>`;
        box.querySelectorAll<HTMLButtonElement>(".geo-hit").forEach((b) => b.addEventListener("click", () => {
          const x = list[Number(b.dataset.i)];
          // 選んだ駅・地名・名所から歩き始める（その場所を出発地点にする）
          state.area = "exact";
          setStart("spot", x.lat, x.lon, { ja: x.name, en: x.name });
          state.firstId = null;
          geoText = "";
          renderRoute();
        }));
        box.querySelector<HTMLButtonElement>(".more-hits")?.addEventListener("click", () => { more = true; draw(); });
      };
      draw();
    } catch { box.innerHTML = `<p class="muted small">${esc(t("geoBusy"))}</p>`; }
  };
  $("#geo-btn").addEventListener("click", geoRun);
  // 書いているあいだも「めぐる場所」をすぐ変える（候補を選ばなくても、ここから歩くと分かるように）
  ($("#geo-q") as HTMLInputElement).addEventListener("input", (e) => {
    geoText = (e.target as HTMLInputElement).value;
    const l = document.querySelector("#area-label"); if (l) l.textContent = areaLabel();
  });
  ($("#geo-q") as HTMLInputElement).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); geoRun(); } });
  // 近い順・全国の場所を押したら、そこを出発地点にしてすぐ作る（その場所も立ち寄り先に入る）
  el.querySelectorAll<HTMLButtonElement>(".sug").forEach((b) => b.addEventListener("click", () => {
    const x = state.suggest[Number(b.dataset.i)];
    saveForm(f);
    state.area = "exact";
    setStart("spot", x.lat, x.lon, { ja: x.name_ja, en: x.name_en ?? x.name_ja });
    state.firstId = x.id;
    renderRoute();
    doPlan($("#route-form") as HTMLFormElement);
  }));
  // 作品の場所が少ないとき：作品の場所を1番目にしたまま、近くの名所も足して作り直す
  document.querySelector("#btn-addnear")?.addEventListener("click", () => {
    const first = r?.stops[0];
    if (!first) return;
    form.work = ""; form.theme = "";
    state.area = "exact";
    setStart("spot", first.lat, first.lon, { ja: first.name_ja, en: first.name_en ?? first.name_ja }, false);
    state.firstId = first.id;
    renderRoute();
    doPlan($("#route-form") as HTMLFormElement);
  });
  // 最初からやり直す：ルート・条件・案内を消して、はじめの形に戻す
  document.querySelector("#route-reset")?.addEventListener("click", () => {
    state.routes = []; state.activeRoute = 0; state.routeNotice = null; state.routeEstimate = null;
    state.suggest = []; state.suggestTitle = null; state.area = "none"; state.firstId = null;
    Object.assign(form, { theme: "", work: "", minutes: 180, pace: "normal", avoidCrowds: false });
    chosen.what = false; chosen.time = false; geoText = "";
    drawRoute(); renderRoute();
    el.scrollTop = 0;
  });
  el.querySelectorAll<HTMLButtonElement>(".from-stop").forEach((b) => b.addEventListener("click", () => {
    const x = stopsNear.get(r!)?.[Number(b.dataset.i)];
    if (!x) return;
    // その駅・バス停から歩くルートに作り直す（②の作品・テーマと③の時間はそのまま）
    state.area = "exact"; state.firstId = null; geoText = "";
    setStart("spot", x.lat, x.lon, { ja: stopName(x, "ja"), en: stopName(x, "en") }, false);
    renderRoute();
    doPlan($("#route-form") as HTMLFormElement);
  }));
  el.querySelectorAll<HTMLButtonElement>(".remove-stop").forEach((b) => b.addEventListener("click", () => { if (r) removeStop(r, b.dataset.id!); }));
  el.querySelectorAll<HTMLButtonElement>(".add-stop").forEach((b) => b.addEventListener("click", () => {
    const x = state.nearby.find((n) => n.id === b.dataset.id);
    if (r && x) addStop(r, x);
  }));
  el.querySelectorAll<HTMLButtonElement>(".route-tab").forEach((b) => b.addEventListener("click", () => { state.activeRoute = Number(b.dataset.i); drawRoute(); renderRoute(); }));
  // 名所ごとの「近くの食事」：下のカフェ・レストランの一覧を、その名所の近くのお店に切りかえて、そこまで動かす
  el.querySelectorAll<HTMLButtonElement>(".food-jump").forEach((b) => b.addEventListener("click", async () => {
    state.foodFocus = b.dataset.id!;
    const s = r?.stops.find((x) => x.id === state.foodFocus);
    if (s && !foodByStop.has(s.id)) {
      try { foodByStop.set(s.id, (await api.foodNear([[s.lat, s.lon]])).food ?? []); } catch { foodByStop.set(s.id, []); }
    }
    renderRoute();
    scrollPanelTo("#sec-food");
  }));
  // 名所ごとの「この近くの名所」：下の近くの名所の一覧を、その名所から近い順に切りかえて、そこまで動かす
  el.querySelectorAll<HTMLButtonElement>(".near-jump").forEach((b) => b.addEventListener("click", () => {
    state.nearFocus = b.dataset.id!;
    renderRoute();
    scrollPanelTo("#sec-nearby");
  }));
  document.querySelector("#near-all")?.addEventListener("click", () => { state.nearFocus = null; renderRoute(); scrollPanelTo("#sec-nearby"); });
  // 近くの名所の「もっと見る」：読んである続きを出す。なければ、同じ条件で歩ける範囲の外の名所を読んで足す
  document.querySelector<HTMLButtonElement>("#near-more")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const inRoute = new Set(r?.stops.map((s) => s.id) ?? []);
    const shown = Math.min(state.nearby.filter((n) => !inRoute.has(n.id)).length, state.nearShow);
    if (state.nearby.filter((n) => !inRoute.has(n.id)).length <= state.nearShow && !state.nearWide && lastPlanBody) {
      btn.disabled = true; btn.textContent = t("making");
      try {
        const res = await api.planRoutes({ ...lastPlanBody, nearbyWide: true });
        const have = new Set(state.nearby.map((n) => n.id));
        state.nearby.push(...(res.nearby ?? []).filter((n) => !have.has(n.id)));
        state.nearby.sort((a, b) => a.distanceM - b.distanceM);
        state.nearWide = true;
      } catch { toast(t("error")); btn.disabled = false; return; }
    }
    state.nearShow = shown + 12;
    renderRoute();
  });
  document.querySelector("#food-all")?.addEventListener("click", () => { state.foodFocus = null; renderRoute(); scrollPanelTo("#sec-food"); });
  // 「ルートに足せるもの」の案内：押すと、その一覧まで動かす
  el.querySelectorAll<HTMLButtonElement>(".jump").forEach((b) => b.addEventListener("click", () => {
    scrollPanelTo(`#${b.dataset.to}`);
  }));
  el.querySelectorAll<HTMLButtonElement>(".add-food").forEach((b) => b.addEventListener("click", () => {
    const x = foodListOf(r!).find((f) => f.id === b.dataset.id);
    if (r && x) addStop(r, foodAsNearby(x));
  }));
  el.querySelectorAll<HTMLButtonElement>(".stop").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.id!;
    // カフェ・レストランには解説がないので、地図をそこへ動かすだけ
    if (isFood(id)) {
      const f = r?.stops.find((x) => x.id === id) ?? foodListOf(r!).find((x) => x.id === id);
      if (f) map.easeTo({ center: [f.lon, f.lat], zoom: Math.max(map.getZoom(), 17), duration: 600 });
      return;
    }
    const s = r?.stops.find((x) => x.id === id) ?? state.nearby.find((x) => x.id === id);
    selectSpot(id, s);
  }));
}

/**
 * 出発地点の選択肢。駅は地域ごとのまとまりに分け、地図の真ん中に近いまとまりから並べる。
 * スポットや地図で選んだときは、その場所も一番上に出す
 */

function saveForm(f: HTMLFormElement) {
  const fd = new FormData(f);
  form.theme = String(fd.get("theme") ?? "");
  form.work = String(fd.get("work") ?? "").trim();
  form.minutes = Number(fd.get("minutes"));
  form.pace = String(fd.get("pace"));
  form.avoidCrowds = fd.get("avoidCrowds") === "on";
}

const fmtMin = (m: number) => {
  const h = Math.floor(m / 60), mm = m % 60;
  if (getLang() === "en") return h ? `${h}h${mm ? ` ${mm}m` : ""}` : `${mm} min`;
  return h ? `${h}時間${mm ? `${mm}分` : ""}` : `${mm}分`;
};

/**
 * OSM の営業時間の書き方（例：Apr 01-Nov 15 Mo-Su 08:30-17:00; Nov 16-Mar 31 Mo-Su 09:00-16:00）を、
 * 曜日・月の名前だけ日本語に置きかえる（意味は変えない。読み取れない書き方はそのまま出す）
 */
const OH_JA: Record<string, string> = {
  Mo: "月", Tu: "火", We: "水", Th: "木", Fr: "金", Sa: "土", Su: "日", PH: "祝日",
  Jan: "1月", Feb: "2月", Mar: "3月", Apr: "4月", May: "5月", Jun: "6月", Jul: "7月", Aug: "8月", Sep: "9月", Oct: "10月", Nov: "11月", Dec: "12月",
  off: "休み", closed: "休み",
};
function hoursText(h: string) {
  if (getLang() === "en") return h;
  if (h.trim() === "24/7") return "24時間";
  return h.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|off|closed)\b/g, (m) => OH_JA[m])
    .replace(/(\d+月) 0?(\d+)日?/g, "$1$2日").replace(/\s*;\s*/g, " ／ ").replace(/:\s/g, " ");
}

/** 近くの食事・カフェは Google マップで探してもらう（店のデータは持たない。閉店した店を出してしまわないように） */
function foodLink(lat: number, lon: number) {
  return `https://www.google.com/maps/search/${encodeURIComponent(getLang() === "en" ? "restaurants cafes" : "飲食店 カフェ")}/@${lat.toFixed(5)},${lon.toFixed(5)},17z`;
}

/** 道順は Google マップに任せる（外部リンクで渡すだけ） */
function mapsLink(r: api.Route) {
  const last = r.stops[r.stops.length - 1];
  const p = new URLSearchParams({ api: "1", travelmode: "walking", destination: `${last.lat},${last.lon}` });
  p.set("origin", `${state.start.lat},${state.start.lon}`);
  const mid = r.stops.slice(0, -1).map((s) => `${s.lat},${s.lon}`).join("|");
  if (mid) p.set("waypoints", mid);
  return `https://www.google.com/maps/dir/?${p}`;
}

/** 最後にルートを頼んだときの条件（近くの名所の「もっと見る」で、同じ条件のまま範囲を広げて聞き直すため） */
let lastPlanBody: Parameters<typeof api.planRoutes>[0] | null = null;
function planRemember(body: Parameters<typeof api.planRoutes>[0]) {
  lastPlanBody = body;
  return api.planRoutes(body);
}

/** 出発地点の仮の値を、地図の真ん中にいちばん近い駅にする（まだ決まっていないときだけ。決めたあとのルートは消さない） */
function ensureStart() {
  if (state.start.key) return;
  const c = map.getCenter();
  const s = nearestStart(c.lat, c.lng);
  if (s) setStart(s.key, s.lat, s.lon, null, false);
}

async function doPlan(f: HTMLFormElement) {
  saveForm(f);
  ensureStart();
  state.pickStart = false;
  const btn = f.querySelector("button[type=submit]") as HTMLButtonElement;
  btn.disabled = true; btn.textContent = t("making");
  try {
    const ok = stepOk();
    if (!ok.where || !ok.what || !ok.time) { renderRoute(); return; }
    // 全国から選ぶ：②に合う場所を、全国から人気の順に出す（押すと、そこから始まるルートを作る）
    // スキップ：作品の舞台から始める（サーバーが、その作品の舞台のうち、よく知られていて地図の真ん中に近い所を選ぶ）
    if (state.area === "work") {
      if (!form.work) { renderRoute(); return; }
      const r = await planRemember({ lat: map.getCenter().lat, lon: map.getCenter().lng, ...form, theme: "", startAt: "spot" });
      state.suggest = []; state.suggestTitle = null;
      // スキップしたときは「出発地点の近くに…がない」ではなく、作品の舞台から始めることと、駅・バス停から歩けることを伝える
      if (r.startUsed && r.routes.length) r.notice = {
        ja: `「${form.work}」の舞台「${r.startUsed.name_ja}」から始めます。下の「近くの駅・バス停から歩く」で、駅やバス停から歩くルートにもできます。`,
        en: `Starts at ${r.startUsed.name_en ?? r.startUsed.name_ja}, a location of "${form.work}". You can also start from a nearby station or bus stop below.` };
      applyResult(r); return;
    }
    if (state.area === "nation") {
      if (form.work) {
        // 作品名のときは、その作品の場所から作る（サーバーが、地図の真ん中にいちばん近い作品の場所を選ぶ）
        const r = await planRemember({ lat: map.getCenter().lat, lon: map.getCenter().lng, ...form, startAt: "spot" });
        state.suggest = []; state.suggestTitle = null;
        applyResult(r); return;
      }
      const list = (await api.themeTop(form.theme)).results.map((x) => ({ ...x, km: null }));
      state.routes = []; state.routeNotice = null;
      state.suggest = list; state.suggestTitle = { ja: `全国の「${themeLabel(form.theme)}」（人気の順）。押すと、そこから始まるルートを作ります`, en: `"${themeLabel(form.theme)}" across Japan (most popular first). Tap one to start a route there` };
      drawRoute(); renderRoute();
      scrollPanelTo(".suggest");
      return;
    }
    // 地図の場所・地名でめぐるときは、出発地点を選ばない（サーバーが、その地域の名所から始める）
    const c = map.getCenter();
    const where = state.area === "place" ? { lat: state.start.lat, lon: state.start.lon, startPlaceId: null, startAt: "spot" as const }
      : { lat: state.start.lat, lon: state.start.lon, startPlaceId: state.start.placeId ?? null, firstPlaceId: state.area === "exact" ? state.firstId : null };
    applyResult(await planRemember({ ...where, ...form }));
  } catch { toast(t("error")); renderRoute(); }
}

/** ルートの答えを画面に出す（結果のところまで動かす） */
function applyResult(res: Awaited<ReturnType<typeof api.planRoutes>>) {
  if (res.error) { toast(res.error); renderRoute(); return; }
  const area = state.area;
  // その地域の名所から始めたとき・作品の場所から始めたときは、地図の出発地点もそこに動かす
  if (res.startUsed) { setStart("spot", res.startUsed.lat, res.startUsed.lon, { ja: res.startUsed.name_ja, en: res.startUsed.name_en ?? res.startUsed.name_ja }, false); state.firstId = res.startUsed.id; }
  state.area = area === "nation" && res.startUsed ? "place" : area;
  state.routes = res.routes; state.activeRoute = 0; state.nearby = res.nearby ?? []; state.foodFocus = null; state.nearFocus = null;
  state.nearShow = 12; state.nearWide = false;
  state.routeNotice = res.notice; state.routeEstimate = res.estimate; state.suggest = res.suggest ?? []; state.suggestTitle = null;
  if (!res.routes.length && !res.outOfArea && !res.notice) toast(t("noRoute"));
  drawRoute();
  renderRoute();
  if (res.routes.length) {
    const first = res.routes[0].stops[0];
    if (first) map.easeTo({ center: [first.lon, first.lat], zoom: Math.max(map.getZoom(), 14), duration: 600 });
    scrollPanelTo("#route-result");
  }
}

/** ルートの近くの駅・バス停（ルートごとに1回だけ聞く）。同じ駅前の「1番乗り場」「2番乗り場」は1つにまとめる */
const stopsNear = new WeakMap<api.Route, api.StopNear[]>();
const stopsAsked = new WeakSet<api.Route>();
const stopName = (x: api.StopNear, lang: "ja" | "en") =>
  lang === "en" ? `${x.name_en ?? x.name}${x.kind === "station" && !/station$/i.test(x.name_en ?? "") ? " Station" : ""}` : `${x.name}${x.kind === "station" && !x.name.endsWith("駅") ? "駅" : ""}`;
async function loadStopsNear(r: api.Route) {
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
function stopsNearHtml(r: api.Route): string {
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

/** カフェ・レストラン（id が「food:」で始まる。名所ではないので、解説やスタンプはない） */
const isFood = (id: string) => id.startsWith("food:");
/** カフェの滞在 30分・レストラン 50分（目安） */
const FOOD_STAY = { cafe: 30, restaurant: 50 } as const;
const foodAsNearby = (x: api.FoodNear): api.Nearby => ({ id: x.id, name_ja: x.name, name_en: x.name_en, kind: x.kind, lat: x.lat, lon: x.lon, distanceM: x.m, known: false, stayMin: FOOD_STAY[x.kind] });
/** 近くのカフェ・レストランは、ルートの名所（お店を除く）ごとに1回だけ聞く。お店を足したり外したりしても聞き直さない */
const foodCache = new Map<string, api.FoodNear[]>();
const foodAsked = new Set<string>();
const foodKey = (r: api.Route) => r.stops.filter((s) => !isFood(s.id)).map((s) => s.id).join(",");
async function loadFoodNear(r: api.Route) {
  const key = foodKey(r);
  if (foodAsked.has(key)) return;
  foodAsked.add(key);
  try {
    const { food } = await api.foodNear(r.stops.filter((s) => !isFood(s.id)).slice(0, 16).map((s) => [s.lat, s.lon]));
    foodCache.set(key, food ?? []);
    if (state.routes[state.activeRoute] && foodKey(state.routes[state.activeRoute]) === key) renderRoute();
  } catch { /* 取れなければ出さない */ }
}
/** 料理の種類（OpenStreetMap の cuisine）を、よくあるものだけ言葉にする */
const CUISINE_JA: Record<string, string> = { ramen: "ラーメン", japanese: "和食", sushi: "寿司", soba: "そば", udon: "うどん", noodle: "麺", coffee_shop: "コーヒー", italian: "イタリアン", chinese: "中華", curry: "カレー", burger: "ハンバーガー", yakiniku: "焼肉", tempura: "天ぷら", donburi: "丼", okonomiyaki: "お好み焼き", pizza: "ピザ", french: "フレンチ", korean: "韓国料理", cake: "ケーキ", tea: "お茶", ice_cream: "アイス", western: "洋食", sweets: "甘味", japanese_sweets: "和菓子", wagashi: "和菓子", izakaya: "居酒屋", yakitori: "焼き鳥", tonkatsu: "とんかつ", bakery: "パン", sandwich: "サンドイッチ", steak_house: "ステーキ", seafood: "海鮮", kaiseki: "懐石", gyudon: "牛丼", chicken: "チキン", indian: "インド料理", thai: "タイ料理" };
const cuisineOf = (c: string | null, lang: "ja" | "en") => {
  if (!c) return "";
  const parts = c.split(/[;,]/).map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 2);
  return lang === "en" ? parts.map((x) => x.replace(/_/g, " ")).join(", ") : parts.map((x) => CUISINE_JA[x]).filter(Boolean).join("・");
};
/**
 * 「近くのカフェ・レストラン」：ルートの名所から 300m 以内のお店（OpenStreetMap）。「＋追加」で名所と同じようにルートに入る
 * （カフェは 30分・レストランは 50分の滞在として計算）。もうルートに入っているお店は出さない
 */
function foodNearHtml(r: api.Route): string {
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
      <small>${esc(t(x.kind === "cafe" ? "foodCafe" : "foodRestaurant"))}${cu ? ` ・ ${esc(cu)}` : ""} ・ ${esc(t(focus ? "foodFromStop" : "stopsNearDist"))} ${x.m}m</small></button>
      <a class="food-more" href="${esc(shopLink(x))}" target="_blank" rel="noopener">${esc(t("foodMore"))} ↗</a></span>
      <button class="btn add-stop add-food" data-id="${esc(x.id)}" type="button">${esc(t("addStop"))}</button></li>`;
  }).join("")}</ul>` : `<p class="muted small">${esc(t("foodNone"))}</p>`}
    <p class="muted small">${esc(t("foodNearNote"))}</p></div>`;
}

/**
 * 横の板（携帯では下の板）の中だけを動かして、その一覧を見せる。
 * scrollIntoView だと、携帯では画面全体まで動いて地図がずれるため
 */
function scrollPanelTo(sel: string) {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return;
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box) return;
  box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 8, behavior: "smooth" });
}

/** お店の中身（写真・メニュー・口コミ・営業時間）は Google マップで見る。名前と場所で探す */
const shopLink = (x: api.FoodNear) => `https://www.google.com/maps/search/${encodeURIComponent(x.name)}/@${x.lat.toFixed(5)},${x.lon.toFixed(5)},18z`;
/** 名所ごとの近くのお店（「近くの食事」を押したときに聞く） */
const foodByStop = new Map<string, api.FoodNear[]>();
/** 今出しているお店の一覧（追加するときに探す） */
const foodListOf = (r: api.Route) => [...(foodCache.get(foodKey(r)) ?? []), ...(state.foodFocus ? foodByStop.get(state.foodFocus) ?? [] : [])];

/**
 * 「ルートに足せるもの」の案内。ルートのすぐ下に出し、押すと下の一覧まで動く。
 * 携帯では一覧がずっと下にあって気づきにくいので、数と一緒に出す
 */
function jumpBarHtml(r: api.Route): string {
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

/** ルートの下に出す、まだ入っていない近くの名所（近い順に12か所まで） */
function nearbyHtml(r: api.Route): string {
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
      <small>${esc(t(`kind_${n.kind}` as Key))} ・ ${esc(t(focus ? "foodFromStop" : "fromStartM"))} ${dist(n.distanceM)}${n.known ? ` ・ <span class="badge">★ ${esc(t("knownBadge"))}</span>` : ""}</small>
      <span class="see-more">${esc(t("seeDetail"))} ›</span></button>
      <button class="btn add-stop" data-id="${n.id}" type="button">${esc(t("addStop"))}</button></li>`).join("")}</ul>
    ${!list.length ? `<p class="muted small">${esc(t("nearbyNoneInReach"))}</p>` : ""}${moreBtn}</div>`;
}

/** 案の説明文（サーバーの texts と同じ書き方。「＋追加」で名所が変わったときに作り直す） */
function storyOf(r: api.Route): api.Bilingual {
  const first = r.stops[0], last = r.stops[r.stops.length - 1];
  const h = Math.floor(r.totalMin / 60), m = r.totalMin % 60;
  const dJa = h ? `約${h}時間${m ? `${m}分` : ""}` : `約${m}分`;
  const dEn = h ? `about ${h}h${m ? ` ${m}min` : ""}` : `about ${m} min`;
  const ja = [r.stops.length === 1 ? `1か所・${dJa}。${first.name_ja}をたずねます。` : `${r.stops.length}か所・${dJa}。${first.name_ja}から${last.name_ja}へ歩きます。`];
  const en = [r.stops.length === 1 ? `1 stop, ${dEn}. Visit ${first.name_en ?? first.name_ja}.` : `${r.stops.length} stops, ${dEn}. Walk from ${first.name_en ?? first.name_ja} to ${last.name_en ?? last.name_ja}.`];
  if (r.variant === "hidden") { ja.push("人の少ない名所を中心に選びました。"); en.push("Focuses on quieter, lesser-known places."); }
  if (r.variant === "relaxed") { ja.push(`1か所に長めに滞在します。${r.breakMin ? "途中で30分の休憩を入れています。" : ""}`); en.push(`Longer stays at each stop.${r.breakMin ? " Includes a 30-minute break." : ""}`); }
  return { ja: ja.join(""), en: en.join(" ") };
}

/** 「直線 × 1.3」の歩く道のり（m）。サーバーの目安と同じ */
function walkM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * 1.3;
}

/** 名所の並びが変わったルートを、新しいルートとして作り直す（歩く時間・到着の目安・合計・説明文） */
function retime(r: api.Route, stops: api.Stop[]): api.Route {
  const kmh = { slow: 3.2, normal: 4.0, fast: 4.8 }[form.pace as "slow" | "normal" | "fast"] ?? 4.0;
  const legs: api.Leg[] = [];
  const out = stops.map((x) => ({ ...x }));
  let clock = 0, walkSum = 0, prev: { lat: number; lon: number; id?: string } = state.start;
  for (const s of out) {
    const m = walkM(prev, s), w = (m / 1000 / kmh) * 60;
    clock += w; walkSum += w;
    legs.push({ from: prev.id ?? "start", to: s.id, walkMin: Math.round(w), distanceM: Math.round(m) });
    s.arriveMin = Math.round(clock);
    clock += s.stayMin;
    prev = s;
  }
  const nr: api.Route = { ...r, stops: out, legs, walkMin: Math.round(walkSum), totalMin: Math.round(clock + r.breakMin) };
  nr.story = storyOf(nr);
  return nr;
}

/** ルートを入れかえて描き直す（道に沿った道順と時間は、あらためて聞き直す） */
function replaceRoute(r: api.Route, nr: api.Route) {
  state.routes = state.routes.map((y) => (y === r ? nr : y));
  drawRoute();
  renderRoute();
}

/**
 * 「＋追加」：いちばん遠回りにならない位置に入れて、歩く時間と到着の目安を計算し直す。
 * ③で決めた時間をこえるときは、何分こえるかを伝えて、追加してよいかを聞く
 */
function addStop(r: api.Route, x: api.Nearby) {
  // カフェ・レストランの滞在は、ゆったりコースでも同じ
  const stayMin = isFood(x.id) ? x.stayMin : Math.round(x.stayMin * (r.variant === "relaxed" ? 1.5 : 1));
  const added: api.Stop = { id: x.id, name_ja: x.name_ja, name_en: x.name_en, kind: x.kind as api.Stop["kind"], lat: x.lat, lon: x.lon, arriveMin: 0, stayMin };
  // 始めの名所が決まっているとき（歩く時間 0 分で始まる）は、その前には入れない
  const pts = [state.start as { lat: number; lon: number }, ...r.stops];
  let best = { pos: r.stops.length, extra: Infinity };
  for (let pos = r.legs[0]?.walkMin === 0 ? 1 : 0; pos <= r.stops.length; pos++) {
    const prev = pts[pos], next = r.stops[pos];
    const extra = walkM(prev, added) + (next ? walkM(added, next) - walkM(prev, next) : 0);
    if (extra < best.extra) best = { pos, extra };
  }
  const nr = retime(r, [...r.stops.slice(0, best.pos), added, ...r.stops.slice(best.pos)]);
  const over = nr.totalMin - form.minutes;
  if (over > 0 && !confirm(getLang() === "en"
    ? `Adding ${nameOf(x)} makes this route about ${over} min longer than the ${form.minutes / 60}h you chose (about ${fmtMin(nr.totalMin)} in total). Add it?`
    : `「${x.name_ja}」を追加すると、③で決めた${timeLabel(form.minutes)}を約${over}分こえます（合計 約${fmtMin(nr.totalMin)}）。追加しますか？`)) return;
  replaceRoute(r, nr);
}

/** 「✕ 外す」：その名所をルートから外して、時間を計算し直す。外した名所は下の一覧に戻る（また追加できる） */
function removeStop(r: api.Route, id: string) {
  const s = r.stops.find((x) => x.id === id);
  if (!s || r.stops.length <= 1) return;
  // カフェ・レストランは、外すと下の「近くのカフェ・レストラン」に自然に戻る
  if (!isFood(id) && !state.nearby.some((n) => n.id === id)) {
    state.nearby.push({ id: s.id, name_ja: s.name_ja, name_en: s.name_en, kind: s.kind, lat: s.lat, lon: s.lon,
      distanceM: Math.round(walkM(state.start, s) / 1.3), known: false, stayMin: Math.round(s.stayMin / (r.variant === "relaxed" ? 1.5 : 1)) });
    state.nearby.sort((a, b) => a.distanceM - b.distanceM);
  }
  replaceRoute(r, retime(r, r.stops.filter((x) => x.id !== id)));
}

/** 道に沿った道順が取れたルート（線の点の列） */
const realWalk = new WeakMap<api.Route, [number, number][]>();
const walkAsked = new WeakSet<api.Route>();
/** ルート1本の道順を、1回だけ聞く。取れたら、歩く時間と到着の目安を道のりで計算し直す */
async function loadWalk(r: api.Route, coords: [number, number][]) {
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

function drawRoute() {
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

// ---- スタンプ ----
async function renderStamps() {
  const el = $("#panel-stamps");
  el.innerHTML = `<h3>${esc(t("myStamps"))}</h3><p class="muted">…</p>`;
  try {
    const { stamps } = await api.stamps(api.deviceId());
    // 100名城などの一覧ごとに、いくつ集めたか（分母は地図にあるものの数）
    const got = new Set(stamps.map((s) => s.place_id));
    const lists = Object.entries(state.meta?.lists ?? {}).map(([k, ids]) => `
      <li><b>${esc(t(`theme_${k}` as Key))}</b>：${ids.filter((id) => got.has(id)).length}／${ids.length}${esc(t("listUnit"))}</li>`).join("");
    el.innerHTML = `<h3>${esc(t("myStamps"))}</h3>${lists ? `<ul class="lists">${lists}</ul><p class="muted small">${esc(t("listNote"))}</p>` : ""}${stamps.length ? `<ul class="stamps">${stamps.map((s) => `
      <li><button class="stop" data-id="${s.place_id}" type="button"><span class="seal">印</span><b>${esc(nameOf(s))}</b>
      <small>${new Date(s.created_at).toLocaleString(getLang() === "en" ? "en-US" : "ja-JP")}</small></button></li>`).join("")}</ul>` : `<p class="muted">${esc(t("noStamps"))}</p>`}`;
    el.querySelectorAll<HTMLButtonElement>(".stop").forEach((b) => b.addEventListener("click", () => {
      const s = stamps.find((x) => x.place_id === b.dataset.id);
      selectSpot(b.dataset.id!, s);
    }));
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
      let more = false;
      // 8件まで出して、「もっと見る」で残りの検索結果（サーバーは最大30件）を出す
      const draw = () => {
        const list = more ? rs : rs.slice(0, 8);
        results.innerHTML = list.length
          ? list.map((r) => `<button type="button" data-id="${r.id}"><span class="dot" style="background:${KIND_COLOR[r.kind] ?? "#546e7a"}"></span>${esc(nameOf(r))}${(getLang() === "en" ? r.pref_en : r.pref_ja) ? `<small class="pref">${esc((getLang() === "en" ? r.pref_en : r.pref_ja) ?? "")}</small>` : ""}</button>`).join("")
            + (!more && rs.length > 8 ? `<button class="more-hits" type="button">${esc(t("showMore", { n: rs.length - 8 }))}</button>` : "")
          : `<div class="muted pad">—</div>`;
        results.hidden = false;
        results.querySelectorAll<HTMLButtonElement>("button[data-id]").forEach((b) => b.addEventListener("click", () => {
          results.hidden = true; searchInput.value = "";
          selectSpot(b.dataset.id!, rs.find((x) => x.id === b.dataset.id));
        }));
        results.querySelector<HTMLButtonElement>(".more-hits")?.addEventListener("click", () => { more = true; draw(); });
      };
      draw();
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
