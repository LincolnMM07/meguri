// ルートの ② 何を見たい？ の選び方（テーマ・作品の一覧と、その数）
import { getLang, t, type Key } from "./i18n";
import { form, state } from "./state";
import { esc } from "./util";

/** 選べるテーマ（データで実際に対応できるものだけ）。value は API が読み取る言葉 */
/** 「tag:」で始まる値は、事実（Wikidata）から決まるテーマ（API の TAG_THEMES） */
export const THEME_GROUPS: Array<{ group: Key | null; items: Array<{ value: string; label: Key }> }> = [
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
export const MIN_THEME_SPOTS = 4;
export const KIND_OF_THEME: Record<string, string> = { "神社": "shrine", "お寺": "temple", "美術館": "museum" };
export function themeCount(value: string): number {
  const m = state.meta;
  if (!m || !value || value === "歴史") return Infinity;
  if (value.startsWith("tag:")) return m.tags[value.slice(4)] ?? 0;
  return m.kinds[KIND_OF_THEME[value]] ?? 0;
}
export const themeOption = (th: { value: string; label: Key }) =>
  `<option value="${th.value}" ${th.value === form.theme ? "selected" : ""}>${esc(t(th.label))}</option>`;

/**
 * 作品のテーマは、配っているスポットのデータ（公式ページで確かめた事実だけが入っている）から作る。
 * ルートにならないので、3か所以上あるものだけを選べるようにする
 */
export const MIN_WORK_SPOTS = 3;
export const WORK_TYPES = ["anime", "game", "film", "drama", "movie", "literature", "stage"] as const;
/** スキップのときの作品の一覧（種類ごと。舞台の数つき）。選ぶと作品名として使う */
export function workPickOptions(): string {
  const lang = getLang();
  const groups = WORK_TYPES.map((type) => {
    const ws = (state.meta?.works ?? []).filter((w) => w.type === type && w.n >= 1).sort((a, b) => b.n - a.n);
    if (!ws.length) return "";
    return `<optgroup label="${esc(t(`theme_${type}_all` as Key))}">${ws.map((w) => `<option value="${esc(w.ja)}" ${w.ja === form.work ? "selected" : ""}>${esc((lang === "en" ? w.en : null) ?? w.ja)}${lang === "en" ? ` (${w.n})` : `（${w.n}）`}</option>`).join("")}</optgroup>`;
  }).join("");
  return `<option value="">${esc(t("workPickNone"))}</option>${groups}`;
}

export function workThemeOptions(): string {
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
      items.push(`<option value="${esc(value)}" ${value === form.theme ? "selected" : ""}>${esc((lang === "en" ? w.en : null) ?? w.ja)}${lang === "en" ? ` (${w.n})` : `（${w.n}）`}</option>`);
    }
    if (items.length) groups.push(`<optgroup label="${esc(t(`themeGroup_${type}`))}">${items.join("")}</optgroup>`);
  }
  return groups.join("");
}

/** よく使うテーマ（押すだけで選べるボタン）。ほかは「ほかのテーマ」の一覧から */
export const QUICK_THEMES: Array<{ value: string; label: Key }> = [
  { value: "", label: "chip_any" }, { value: "お寺", label: "chip_temple" }, { value: "神社", label: "chip_shrine" },
  { value: "tag:sekai_isan", label: "chip_sekai" }, { value: "tag:meijo100", label: "chip_castle" }, { value: "tag:sakura100", label: "chip_sakura" },
  { value: "tag:onsen", label: "chip_onsen" }, { value: "tag:indoor", label: "chip_rain" },
];
export const TIME_CHOICES = [60, 120, 180, 240, 360];
/** いま選んでいるテーマの名前（条件のまとめに出す） */
export function themeLabel(value: string): string {
  const q = QUICK_THEMES.find((x) => x.value === value);
  if (q) return t(q.label);
  for (const g of THEME_GROUPS) for (const it of g.items) if (it.value === value) return t(it.label);
  const w = value.startsWith("tag:work:") ? state.meta?.works.find((x) => `tag:work:${x.key}` === value) : null;
  if (w) return (getLang() === "en" ? w.en : null) ?? w.ja;
  if (value.startsWith("tag:")) { const k = `theme_${value.slice(4)}_all`; return t(k as Key); }
  return value;
}
