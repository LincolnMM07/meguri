// 名所の画面と、ユーザーが登録した聖地
import { type GeoJSONSource } from "maplibre-gl";
import * as api from "./api";
import { getLang, t, type Key } from "./i18n";
import { foodLink, hoursText } from "./food";
import { AUTO_STAMP_M, gotStamp } from "./main";
import { geolocate, map } from "./map";
import { clearGeoText, doPlan, renderRoute, setStart } from "./route-view";
import { stampSeal } from "./stamp-fx";
import { chosen, state } from "./state";
import { bindDevLoc, devLocButton, showTab, toast } from "./ui";
import { $, KIND_COLOR, cellKey, esc, metersTo, nameOf, safeUrl } from "./util";

// ---- 名所の解説（区画のファイル）----
/** 区切りの記号を、言葉に合わせる（英語の中に「：」「（）」「・」を出さない） */
const pu = () => getLang() === "en"
  ? { colon: ": ", open: " (", close: ")", dot: " · ", sep: " · " }
  : { colon: "：", open: "（", close: "）", dot: " ・ ", sep: "・" };

/** 区画を1つ読む（同じ区画を2回読まない）。名所を押したときに、その名所の入った区画だけを読む */
export function loadCell(key: string): Promise<void> {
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

// ---- スポット ----
/**
 * スポットを開く。まだ読んでいない区画のスポット（検索・ルート・スタンプから開いたとき）は、
 * 位置から区画を決めて、その区画を読んでから開く
 */
// ---- ユーザーが登録した聖地 ----
export const USER_SPOT_ZOOM = 11;
export let userSeq = 0;
export async function refreshUserSpots() {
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
export function selectUserSpot(id: number) {
  const u = state.userSpots.get(id);
  if (!u) return;
  state.selected = null; state.selectedUser = id; state.registering = false;
  const wide = window.innerWidth >= 820;
  map.easeTo({ center: [u.lon, u.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 600, offset: wide ? [190, 0] : [0, -window.innerHeight * 0.22] });
  showTab("spot");
  renderSpot();
}
/** 名所の画面を閉じて、はじめの画面に戻る */
export function closeSpot() {
  state.selected = null; state.selectedUser = null; state.registering = false;
  renderSpot();
}
export function renderUserSpot(el: HTMLElement, u: api.UserSpot) {
  const wd = u.source === "wikidata";
  const near = state.me ? metersTo(state.me, u) <= 100 : false;
  el.innerHTML = `
    <button class="close-btn" id="spot-close" type="button" aria-label="${esc(t("close"))}">✕ ${esc(t("close"))}</button>
    <div class="spot-head">
      <span class="kind" style="background:${wd ? "#7b4fd6" : "#e0457b"}">★ ${esc(t(wd ? "wd_label" : "us_label"))}</span>
      <h2>${esc(u.name)}</h2>
      <div class="muted">${esc(u.work_name)}${u.episode ? `${pu().sep}${esc(u.episode)}` : ""}</div>
    </div>
    ${wd ? `<p class="text">${esc(t("wd_note"))}</p>
      <p class="sources">${esc(t("sources"))}${pu().colon}<a href="https://www.wikidata.org/wiki/${esc(u.work_key)}" target="_blank" rel="noopener">Wikidata${pu().open}${esc(u.work_name)}${pu().close}</a>${u.place_qid ? `${pu().dot}<a href="https://www.wikidata.org/wiki/${esc(u.place_qid)}" target="_blank" rel="noopener">Wikidata${pu().open}${esc(u.name)}${pu().close}</a>` : ""}</p>`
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
export let seichiWorks: api.SeichiWork[] | null = null;
export const normW = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s!！?？☆★△・:：〜~\-ー'"「」『』()（）]/g, "");
export function renderRegister(el: HTMLElement) {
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

export async function selectSpot(id: string, pos?: { lat: number; lon: number }, cell?: string) {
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

export function renderSpot() {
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
      <figcaption>${esc(t("photo"))}${pu().colon}<a href="${esc(safeUrl(s.image.page))}" target="_blank" rel="noopener">${esc(s.image.artist)}</a>${pu().open}${s.image.licenseUrl ? `<a href="${esc(safeUrl(s.image.licenseUrl))}" target="_blank" rel="noopener">${esc(s.image.license)}</a>` : esc(s.image.license)}${pu().close}${lang === "en" ? " " : ""}Wikimedia Commons</figcaption></figure>` : ""}
    </div>
    ${isHidden ? `<p class="notice">${esc(t("hiddenText"))}</p>` : text ? `<p class="text">${esc(text)}</p><p class="how">${esc(t("howMade"))}</p>` : `<p class="muted">${esc(t("noText"))}</p>`}
    ${wpText ? `<blockquote class="wp"><p>${esc(wpText)}</p><footer>${esc(t("wpFrom"))} <a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipedia</a>${pu().open}<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.${lang}" target="_blank" rel="noopener">CC BY-SA 4.0</a>${pu().close}</footer></blockquote>` : ""}
    ${s.website || s.hours || s.fee ? `<dl class="info">
      ${s.website ? `<dt>${esc(t("website"))}</dt><dd><a href="${esc(safeUrl(s.website))}" target="_blank" rel="noopener">${esc(s.website.replace(/^https?:\/\//, "").replace(/\/$/, "").slice(0, 40))}</a></dd>` : ""}
      ${s.hours ? `<dt>${esc(t("hours"))}</dt><dd>${esc(hoursText(s.hours))}</dd>` : ""}
      ${s.fee ? `<dt>${esc(t("fee"))}</dt><dd>${esc(t(s.fee === "yes" ? "feeYes" : "feeNo"))}</dd>` : ""}
      </dl>${s.hours || s.fee ? `<p class="how">${esc(t("osmInfoNote"))}${s.checked ? `${pu().open}${esc(t("checkedOn"))} ${esc(s.checked)}${pu().close}` : ""}</p>` : ""}` : ""}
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
    <p class="sources">${esc(t("sources"))}${pu().colon}<a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipedia</a>${pu().dot}<a href="${esc(s.wikidata)}" target="_blank" rel="noopener">Wikidata</a></p>
    ${devLocButton()}`;
  $("#btn-checkin").addEventListener("click", () => doCheckin(s.id));
  // スタンプを押した瞬間は、携帯を短くふるわせる
  if (anim) navigator.vibrate?.([30, 60, 120]);
  $("#spot-close").addEventListener("click", closeSpot);
  $("#btn-start-here").addEventListener("click", () => {
    // このスポットを出発地点にして、すぐにルートを作る
    setStart("spot", s.lat, s.lon, { ja: s.name_ja, en: s.name_en ?? s.name_ja }, false, s.id);
    state.area = "exact";
    clearGeoText();
    showTab("route");
    renderRoute();
    // ②③がもう決まっていれば、すぐに作る。まだなら、②③を選ぶ画面を開いたままにする
    if (chosen.what && chosen.time) doPlan($("#route-form") as HTMLFormElement);
  });
  document.querySelector("#btn-report")?.addEventListener("click", () => doReport(s.id));
  bindDevLoc();
}

export async function doCheckin(placeId: string) {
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

export async function doReport(placeId: string) {
  const reason = prompt(t("reportAsk"));
  if (reason === null) return;
  try {
    await api.report({ placeId, lang: getLang(), reason });
    state.hidden.add(`${placeId}:${getLang()}`);
    toast(t("reported"));
    renderSpot();
  } catch { toast(t("error")); }
}
