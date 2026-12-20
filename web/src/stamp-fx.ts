// スタンプの印と、押したときの飾り（HTML を返すだけ）
import { t } from "./i18n";
import { state } from "./state";
import { esc, nameOf } from "./util";

/** 名所の写真の上に押す、スタンプの印（赤い丸）。anim のときは、上から押し付ける動き */
export function stampSeal(s: { name_ja: string; name_en: string | null; id: string }, anim: boolean) {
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
export function stampFx() {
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
export function confetti() {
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
