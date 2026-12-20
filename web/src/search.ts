// 上の「名所を探す」欄
import * as api from "./api";
import { getLang, t } from "./i18n";
import { selectSpot } from "./spot-view";
import { $, KIND_COLOR, esc, nameOf } from "./util";

// ---- 検索 ----
export const searchInput = $("#search") as HTMLInputElement;
export const results = $("#search-results");
export let searchTimer = 0;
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
