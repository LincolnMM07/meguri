// 画面の部品（知らせ・タブ・テスト用の項目）
import { t } from "./i18n";
import { renderAll, setMe } from "./main";
import { renderStamps } from "./stamps";
import { state } from "./state";
import { $, esc } from "./util";

// ---- 画面の部品 ----
export function toast(msg: string) {
  const el = $("#toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout((el as unknown as { _t?: number })._t);
  (el as unknown as { _t?: number })._t = window.setTimeout(() => (el.hidden = true), 3500);
}

export function showTab(name: string) {
  document.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  for (const p of ["spot", "route", "stamps"]) $(`#panel-${p}`).hidden = p !== name;
  if (name === "stamps") renderStamps();
}
document.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab!)));

/** テスト用の項目は、手元で動かしているときか、アドレスに ?debug=1 を付けたときだけ出す */
export const SHOW_DEV = import.meta.env.DEV || new URLSearchParams(location.search).has("debug");
// テスト用：手元か ?debug=1 のときだけ、現在地を数字で決められるようにする（自動スタンプの確かめに使う）
if (SHOW_DEV) (window as unknown as { meguriTest: unknown }).meguriTest = { setMe: (lat: number, lon: number) => setMe(lat, lon) };
export function devLocButton() {
  if (!SHOW_DEV) return "";
  return `<button class="link dev" id="dev-loc" type="button">🧪 ${esc(state.devPick ? t("devLocOn") : t("devLoc"))}</button>`;
}
export function bindDevLoc() {
  document.querySelectorAll<HTMLButtonElement>("#dev-loc").forEach((b) => b.addEventListener("click", () => {
    state.devPick = !state.devPick; renderAll(); if (state.devPick) toast(t("devLocOn"));
  }));
}

/**
 * 横の板（携帯では下の板）の中だけを動かして、その一覧を見せる。
 * scrollIntoView だと、携帯では画面全体まで動いて地図がずれるため
 */
export function scrollPanelTo(sel: string) {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return;
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box) return;
  box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 8, behavior: "smooth" });
}
