// 集めたスタンプの画面
import * as api from "./api";
import { getLang, t, type Key } from "./i18n";
import { selectSpot } from "./spot-view";
import { state } from "./state";
import { $, esc, nameOf } from "./util";

// ---- スタンプ ----
export async function renderStamps() {
  const el = $("#panel-stamps");
  el.innerHTML = `<h3>${esc(t("myStamps"))}</h3><p class="muted">…</p>`;
  try {
    const { stamps } = await api.stamps(api.deviceId());
    // 100名城などの一覧ごとに、いくつ集めたか（分母は地図にあるものの数）
    const got = new Set(stamps.map((s) => s.place_id));
    // 区切りの記号は、言葉に合わせる（英語の中に「：」「／」を出さない）
    const en = getLang() === "en";
    const lists = Object.entries(state.meta?.lists ?? {}).map(([k, ids]) => `
      <li><b>${esc(t(`theme_${k}` as Key))}</b>${en ? ": " : "："}${ids.filter((id) => got.has(id)).length}${en ? " / " : "／"}${ids.length}${esc(t("listUnit"))}</li>`).join("");
    el.innerHTML = `<h3>${esc(t("myStamps"))}</h3>${lists ? `<ul class="lists">${lists}</ul><p class="muted small">${esc(t("listNote"))}</p>` : ""}${stamps.length ? `<ul class="stamps">${stamps.map((s) => `
      <li><button class="stop" data-id="${s.place_id}" type="button"><span class="seal">印</span><b>${esc(nameOf(s))}</b>
      <small>${new Date(s.created_at).toLocaleString(getLang() === "en" ? "en-US" : "ja-JP")}</small></button></li>`).join("")}</ul>` : `<p class="muted">${esc(t("noStamps"))}</p>`}`;
    el.querySelectorAll<HTMLButtonElement>(".stop").forEach((b) => b.addEventListener("click", () => {
      const s = stamps.find((x) => x.place_id === b.dataset.id);
      selectSpot(b.dataset.id!, s);
    }));
  } catch { el.innerHTML = `<p class="notice">${esc(t("error"))}</p>`; }
}
