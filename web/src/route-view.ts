// ルートの画面：① どこ ② 何 ③ 何時間 → 3つの案（全体の組み立て）
import { type GeoJSONSource } from "maplibre-gl";
import * as api from "./api";
import { getLang, t, type Key } from "./i18n";
import { foodAsNearby, foodByStop, isFood } from "./food";
import { useGpsStart } from "./main";
import { geolocate, map, previewPlace } from "./map";
import { composeHits, fmtMin, matchStarts, mergeNearby, timeLabel } from "./route-calc";
import { selectSpot } from "./spot-view";
import { chosen, form, state, stepOk, type StartKey } from "./state";
import { scrollPanelTo, toast } from "./ui";
import { $, ROUTE_COLOR, esc, nameOf } from "./util";
import { addStop, drawRoute, realWalk, removeStop } from "./route-edit";
import { foodListOf, foodNearHtml, jumpBarHtml, nearbyHtml, stopName, stopsNear, stopsNearHtml } from "./route-lists";
import { MIN_THEME_SPOTS, QUICK_THEMES, THEME_GROUPS, TIME_CHOICES, themeCount, themeLabel, themeOption, workPickOptions, workThemeOptions } from "./route-themes";

/** 地図の真ん中などから、いちばん近い出発地点の駅 */
export function nearestStart(lat: number, lon: number) {
  const d = (s: { lat: number; lon: number }) => (s.lat - lat) ** 2 + ((s.lon - lon) * 0.82) ** 2;
  return [...(state.meta?.starts ?? [])].sort((a, b) => d(a) - d(b))[0];
}

export function startFeature(): GeoJSON.Feature {
  return { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [state.start.lon, state.start.lat] } };
}

/** 地名・駅・名所を探す：めぐりの名所（すぐ出る）と、住所・地名（OpenStreetMap）の両方から */
export async function findPlaces(q: string) {
  const lang = getLang();
  const [mine, geo] = await Promise.all([api.search(q).catch(() => ({ results: [] })), q.length >= 2 ? api.geocode(q).catch(() => ({ results: [], error: "busy" })) : Promise.resolve({ results: [] })]);
  // 最初に出すのは名所3件と地名4件。「もっと見る」で、名所（検索で出る分まで）と地名のすべてを出す
  type Hit = { name: string; detail: string; lat: number; lon: number; icon: string; bi?: api.Bilingual };
  const mineAll: Hit[] = mine.results.map((x) => ({ name: lang === "en" ? x.name_en ?? x.name_ja : x.name_ja, detail: t(`kind_${x.kind}` as Key), lat: x.lat, lon: x.lon, icon: "📍" }));
  // 名前が合う出発の駅を、地名の候補のいちばん上に出す。同じ駅を地名の検索でも見つけたときは、1つにする（500m 以内）
  const stations: Hit[] = matchStarts(state.meta?.starts ?? [], q, lang);
  const sameAsStation = (x: { name: string; lat: number; lon: number }) =>
    stations.some((s) => (s.bi?.ja === x.name || s.bi?.en === x.name) && Math.abs(s.lat - x.lat) < 0.0045 && Math.abs(s.lon - x.lon) < 0.0055);
  const geoAll: Hit[] = [...stations, ...geo.results.filter((x) => !sameAsStation(x))
    .map((x) => ({ name: x.name, detail: lang === "en" ? x.detail_en ?? x.detail : x.detail, lat: x.lat, lon: x.lon, icon: x.icon ?? "📍" }))];
  return { ...composeHits(mineAll, geoAll, q), credit: geo.results.length > 0 };
}
/** 欄に書いたまま、まだ候補を選んでいない言葉（画面を描き直しても消さない） */
export let geoText = "";
/** 書きかけの地名を消す（名所の画面の「ここから出発」で使う） */
export function clearGeoText() { geoText = ""; }

export function setStart(key: StartKey, lat: number, lon: number, name: api.Bilingual | null, fly = true, placeId?: string) {
  state.start = { key, lat, lon, name, placeId };
  (map.getSource("start") as GeoJSONSource | undefined)?.setData(startFeature());
  state.routes = []; state.routeNotice = null; state.routeEstimate = null; state.suggest = []; state.suggestTitle = null;
  drawRoute();
  if (fly) map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 14), duration: 600 });
}
/** 「どこをめぐる？」の今の答え（地図の場所なら、地図の真ん中にいちばん近い駅の名前で出す） */
export function areaLabel(): string {
  const lang = getLang();
  // まだ決めていない：欄に書いているときは「候補から選んで」と案内する（書いただけでは決まらない）
  if (state.area === "none") return geoText.trim() ? t("area_pickHint") : t("area_none");
  if (state.area === "nation") return t("area_nation");
  if (state.area === "work") return t("area_work");
  if (state.area === "gps") return t("area_gps");
  if (state.area === "exact" && !state.firstId && state.start.name) return `${state.start.name[lang]}${t("walkFrom")}`;
  return state.start.name ? `${state.start.name[lang]}${state.area === "place" ? t("around") : ""}` : t("area_none");
}

export function renderRoute() {
  const el = $("#panel-route");
  const lang = getLang();
  const r = state.routes[state.activeRoute];
  const done = state.routes.length > 0;
  // 区切りの記号は、言葉に合わせる（英語の中に「・」「：」を出さない）
  const sep = lang === "en" ? " · " : "・", colon = lang === "en" ? ": " : "：";
  const summary = `${form.work ? (lang === "en" ? `"${form.work}"` : `「${form.work}」`) : themeLabel(form.theme)}${sep}${timeLabel(form.minutes)}${sep}${areaLabel()}${sep}${t("pace")}${colon}${t(`pace_${form.pace}` as Key)}`;
  const moreSelected = !QUICK_THEMES.some((x) => x.value === form.theme);
  const ok = stepOk();
  const canMake = ok.where && ok.what && ok.time;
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
      <details class="more" ${state.area === "work" || form.work ? "open" : ""}><summary>${esc(t("moreWork"))}</summary>
      <input name="work" type="search" maxlength="60" value="${esc(form.work)}" placeholder="${esc(t("workNameHint2"))}"/>
      </details>
      </fieldset>

      <fieldset class="step" id="step-time" ${ok.where && ok.what ? "" : "disabled"}>
      <h3 class="q">${esc(t("q_time"))}</h3>
      <p class="step-lock" id="lock-time" ${ok.where && ok.what ? "hidden" : ""}>${esc(t(ok.where ? "lock_what" : "lock_where"))}</p>
      <input type="hidden" name="minutes" value="${form.minutes}"/>
      <div class="chips">${TIME_CHOICES.map((m) => `<button type="button" class="chip ${chosen.time && m === form.minutes ? "on" : ""}" data-min="${m}">${esc(timeLabel(m))}</button>`).join("")}</div>
      <details class="more"><summary>${esc(t("detailSettings"))}${colon}${esc(t(`pace_${form.pace}` as Key))}</summary>
        <p class="small">${esc(t("pace"))}</p>
        <div class="chips pace-chips">${["slow", "normal", "fast"].map((p) =>
          `<button type="button" class="chip ${p === form.pace ? "on" : ""}" data-pace="${p}" aria-pressed="${p === form.pace}">${esc(t(`pace_${p}` as Key))}</button>`).join("")}</div>
        <label class="check"><input type="checkbox" name="avoidCrowds" ${form.avoidCrowds ? "checked" : ""}/> ${esc(t("avoidCrowds"))}</label>
      </details>
      </fieldset>
      <p class="make-why" id="make-why" role="status" ${canMake ? "hidden" : ""}>⚠&nbsp;${esc(t(!ok.where ? "lock_where" : !ok.what ? "lock_what" : "lock_time"))}</p>
      <button class="btn primary wide" type="submit" ${canMake ? "" : "disabled"}>${esc(t("makeRoute"))}</button>
      <p class="muted small make-note">${esc(t(state.area === "nation" && !form.work ? "makeRouteNoteNation" : "makeRouteNote"))}</p>
    </form>
    </details>
    ${state.routeNotice ? `<p class="notice">${esc(state.routeNotice[lang])}</p>` : ""}
    ${state.suggest.length ? `<div class="suggest">${state.suggestTitle ? `<p class="muted small">${esc(state.suggestTitle[lang])}</p>` : ""}${state.suggest.map((x, i) => `<button class="geo-hit sug" type="button" data-i="${i}"><b>📍 ${esc(lang === "en" ? x.name_en ?? x.name_ja : x.name_ja)}</b><small>${esc(x.km != null ? `${t("suggestFrom")} ${x.km}km` : t("suggestHere"))}</small></button>`).join("")}</div>` : ""}
    ${done ? `
      <button class="btn ghost wide" id="route-reset" type="button">↺ ${esc(t("resetRoute"))}</button>
      <div class="route-tabs" id="route-result">${state.routes.map((x, i) => `<button class="route-tab ${i === state.activeRoute ? "active" : ""}" data-i="${i}" style="--c:${ROUTE_COLOR[x.variant]}" type="button">${esc(x.title[lang])}<small>${x.stops.length}${lang === "en" ? " stops" : "か所"}${sep}${fmtMin(x.totalMin)}</small></button>`).join("")}</div>
      ${r ? `<div class="route-detail">
        <p class="text">${esc(r.story[lang])}</p>
        ${r.legs[0]?.walkMin > 0 && state.start.name ? `<p class="start-row">🚩 ${esc(t("startLabel"))}${colon}<b>${esc(state.start.name[lang])}</b></p>` : ""}
        <ol class="stops">${r.stops.map((s, i) => `
          <li>${r.legs[i].walkMin > 0 ? `<span class="leg">🚶 ${esc(t("walk"))} ${r.legs[i].walkMin}${esc(t("minutes"))}</span>`
            // 歩く時間が0分：1番目なら出発地点そのもの。途中なら、前の名所のすぐ隣（「ここから出発」と出すと、途中から始まるように見える）
            : i === 0 ? `<span class="leg">🚩 ${esc(t("startHereLabel"))}</span>` : `<span class="leg">🚶 ${esc(t("nextDoor"))}</span>`}
            <div class="stop-row"><span class="num" style="--c:${ROUTE_COLOR[r.variant]}">${i + 1}</span><button class="stop" data-id="${s.id}" type="button"><b>${isFood(s.id) ? (s.kind === "cafe" ? "☕ " : "🍽 ") : ""}${esc(nameOf(s))}${state.stamped.has(s.id) ? ` <span class="mini-seal" title="${esc(t("stampDone"))}">${esc(t("sealMark"))}</span>` : ""}</b>
            <small>${esc(t("arrive"))} +${fmtMin(s.arriveMin)}${lang === "en" ? " · " : " ・ "}${esc(t("stay"))} ${s.stayMin}${esc(t("minutes"))}</small>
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
    ($("#make-why") as HTMLElement).hidden = !!(o.where && o.what && o.time);
  });
  // 何時間？
  f.querySelectorAll<HTMLButtonElement>("[data-min]").forEach((b) => b.addEventListener("click", () => { setHidden("minutes", b.dataset.min!); chosen.time = true; saveForm(f); renderRoute(); }));
  // 歩くペース：ボタンで選ぶ（キーボードの矢印で、知らないうちに変わらないように、選択欄は使わない）
  f.querySelectorAll<HTMLButtonElement>("[data-pace]").forEach((b) => b.addEventListener("click", () => {
    saveForm(f);
    const p = b.dataset.pace;
    if (p === "slow" || p === "normal" || p === "fast") form.pace = p;
    renderRoute();
  }));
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
          ? list.map((x, i) => `<button class="geo-hit" type="button" data-i="${i}"><b><span class="geo-icon" aria-hidden="true">${x.icon}</span> ${esc(x.name)}</b><small>${esc(x.detail)}</small></button>`).join("")
            + (!more && left > 0 ? `<button class="link more-hits" type="button">${esc(t("showMore", { n: left }))}</button>` : "")
            + (list.length ? `<p class="muted small">${esc(t("geoPreviewHint"))}</p>` : "")
            + (credit ? `<p class="muted small">${esc(t("geoCredit2"))}</p>` : "")
          : `<p class="muted small">${esc(t("geoNone"))}</p>`;
        // 候補にマウスを乗せる（キーボードのフォーカスも）と、地図でその場所を確かめられる。離れると印を消す
        box.querySelectorAll<HTMLButtonElement>(".geo-hit").forEach((b) => {
          const show = () => { const x = list[Number(b.dataset.i)]; if (x) previewPlace({ lat: x.lat, lon: x.lon }); };
          b.addEventListener("mouseenter", show);
          b.addEventListener("focus", show);
          b.addEventListener("mouseleave", () => previewPlace(null));
          b.addEventListener("blur", () => previewPlace(null));
        });
        box.querySelectorAll<HTMLButtonElement>(".geo-hit").forEach((b) => b.addEventListener("click", () => {
          const x = list[Number(b.dataset.i)];
          previewPlace(null);
          // 選んだ駅・地名・名所から歩き始める（その場所を出発地点にする）
          state.area = "exact";
          setStart("spot", x.lat, x.lon, x.bi ?? { ja: x.name, en: x.name });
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
    chosen.what = false; chosen.time = true; geoText = "";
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
        state.nearby = mergeNearby(state.nearby, res.nearby ?? []);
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

export function saveForm(f: HTMLFormElement) {
  const fd = new FormData(f);
  form.theme = String(fd.get("theme") ?? "");
  form.work = String(fd.get("work") ?? "").trim();
  // 時間の欄は、入力できない場面（fieldset が無効）では FormData に入らない。その場合は今の値を残す（0分になるのを防ぐ）
  const m = Number(fd.get("minutes"));
  if (m > 0) form.minutes = m;
  // 混雑の欄も、無効のときは今の値を残す
  const cb = f.querySelector<HTMLInputElement>('input[name="avoidCrowds"]');
  if (cb && !cb.disabled) form.avoidCrowds = cb.checked;
}

/** 道順は Google マップに任せる（外部リンクで渡すだけ） */
export function mapsLink(r: api.Route) {
  const last = r.stops[r.stops.length - 1];
  const p = new URLSearchParams({ api: "1", travelmode: "walking", destination: `${last.lat},${last.lon}` });
  p.set("origin", `${state.start.lat},${state.start.lon}`);
  const mid = r.stops.slice(0, -1).map((s) => `${s.lat},${s.lon}`).join("|");
  if (mid) p.set("waypoints", mid);
  return `https://www.google.com/maps/dir/?${p}`;
}

/** 最後にルートを頼んだときの条件（近くの名所の「もっと見る」で、同じ条件のまま範囲を広げて聞き直すため） */
export let lastPlanBody: Parameters<typeof api.planRoutes>[0] | null = null;
export function planRemember(body: Parameters<typeof api.planRoutes>[0]) {
  lastPlanBody = body;
  return api.planRoutes(body);
}

/** 出発地点の仮の値を、地図の真ん中にいちばん近い駅にする（まだ決まっていないときだけ。決めたあとのルートは消さない） */
export function ensureStart() {
  if (state.start.key) return;
  const c = map.getCenter();
  const s = nearestStart(c.lat, c.lng);
  if (s) setStart(s.key, s.lat, s.lon, null, false);
}

export async function doPlan(f: HTMLFormElement) {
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
export function applyResult(res: Awaited<ReturnType<typeof api.planRoutes>>) {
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
