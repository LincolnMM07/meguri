/**
 * ① 土台：倉庫の事実を、決まった形の文にはめる（AIは使わない）。
 * ここで作った文は、事実そのものから作るので、間違いが入る余地がない。
 * 値が2つ以上ある年は、記録として並べるだけにする（「諸説あり」とは書かない。最初の年と建て直した年のこともあるため）。値のない項目は文にしない。
 */
export type Fact = { id: number; prop: string; value: string; label_ja?: string | null; label_en?: string | null };
export type Kind = "shrine" | "temple" | "castle" | "garden" | "museum" | "onsen" | "roadside" | "spot";

const KIND_JA: Record<Kind, string> = { shrine: "神社", temple: "寺院", castle: "城", garden: "庭園", museum: "博物館・美術館", onsen: "温泉", roadside: "道の駅", spot: "名所" };
const KIND_EN: Record<Kind, string> = { shrine: "Shinto shrine", temple: "Buddhist temple", castle: "castle", garden: "garden", museum: "museum", onsen: "hot spring", roadside: "roadside station", spot: "landmark" };

const byProp = (facts: Fact[], prop: string) => facts.filter((f) => f.prop === prop);
const jaList = (xs: string[]) => xs.join("・");
const enList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const labelsJa = (fs: Fact[]) => [...new Set(fs.map((f) => f.label_ja).filter(Boolean) as string[])];
const labelsEn = (fs: Fact[]) => [...new Set(fs.map((f) => f.label_en).filter(Boolean) as string[])];

/** 文に使った事実の ID も返す（あとで「どの事実から作ったか」を記録するため） */
export function templateText(name: { ja: string; en?: string | null }, kind: Kind, facts: Fact[], typeFact?: Fact) {
  const used = new Set<number>();
  const use = (fs: Fact[]) => fs.forEach((f) => used.add(f.id));
  const ja: string[] = [];
  const en: string[] = [];
  const nameEn = name.en ?? name.ja;
  // 種類が「名所」のときは、あいまいな言葉を使わず Wikidata の分類の名前を使う（例：道路橋）
  const kindJa = kind === "spot" && typeFact?.label_ja ? typeFact.label_ja : KIND_JA[kind];
  const kindEn = kind === "spot" && typeFact?.label_en ? typeFact.label_en : KIND_EN[kind];
  if (kind === "spot" && typeFact) used.add(typeFact.id);

  const years = byProp(facts, "founded");
  const founders = byProp(facts, "founder");
  const fJa = labelsJa(founders);
  // 創設者・祭神は、一部の人だけを書くと意味が変わる（「1人で建てた」と読める）ので、全員の英語名がそろったときだけ使う
  const complete = (fs: Fact[]) => fs.every((f) => f.label_en);
  const fEn = complete(founders) ? labelsEn(founders) : [];
  // 「創建」は寺社だけに使う。城は「築かれた」、それ以外は「できた」
  const verbJa = kind === "castle" ? "築かれた" : kind === "shrine" || kind === "temple" ? "創建された" : "できた";
  const verbEn = kind === "castle" ? "built" : kind === "shrine" || kind === "temple" ? "founded" : "established";

  if (years.length === 1) {
    use(years);
    if (fJa.length) { use(founders); ja.push(`${name.ja}は、${years[0].value}年に${jaList(fJa)}によって${verbJa}${kindJa}です。`); }
    else ja.push(`${name.ja}は、${years[0].value}年に${verbJa}${kindJa}です。`);
    if (fEn.length) en.push(`${nameEn} is a ${kindEn} ${verbEn} in ${years[0].value} by ${enList(fEn)}.`);
    else en.push(`${nameEn} is a ${kindEn} ${verbEn} in ${years[0].value}.`);
  } else if (years.length > 1) {
    use(years);
    const ys = years.map((y) => Number(y.value)).sort((a, b) => a - b);
    // 2つ以上の年は、言い伝えの違いのことも、最初の年と建て直した年のこともある（宇治橋：646年と1996年）。
    // どちらか決められないので、「諸説あり」とは書かず、記録があることだけを書く
    ja.push(`${name.ja}は${kindJa}です。${verbJa}年として、${ys.map((y) => `${y}年`).join("・")}が記録されています。`);
    en.push(`${nameEn} is a ${kindEn}. Recorded years for when it was ${verbEn}: ${ys.join(", ")}.`);
  } else {
    ja.push(`${name.ja}は${kindJa}です。`);
    en.push(`${nameEn} is a ${kindEn}.`);
  }
  // 年がないときだけ、創設者を別の文で
  if (years.length !== 1 && fJa.length) {
    use(founders);
    ja.push(`${jaList(fJa)}にゆかりがあります。`);
    if (fEn.length) en.push(`It is associated with ${enList(fEn)}.`);
  }

  const deities = byProp(facts, "deity");
  if (deities.length && (kind === "shrine" || kind === "temple")) {
    const dJa = labelsJa(deities); const dEn = complete(deities) ? labelsEn(deities) : [];
    if (dJa.length) { use(deities); ja.push(`${kind === "shrine" ? "祭神" : "本尊"}は${jaList(dJa)}です。`); }
    if (dEn.length) en.push(`${kind === "shrine" ? "It enshrines" : "Its principal image is"} ${enList(dEn)}.`);
  }

  const heritage = byProp(facts, "heritage");
  const hJa = labelsJa(heritage); const hEn = labelsEn(heritage);
  if (hJa.length) { use(heritage); ja.push(`${jaList(hJa)}に指定・登録されています。`); }
  if (hEn.length) en.push(`It is designated as ${enList(hEn)}.`);

  const style = byProp(facts, "style");
  const sJa = labelsJa(style); const sEn = labelsEn(style);
  if (sJa.length) { use(style); ja.push(`建築様式は${jaList(sJa)}です。`); }
  if (sEn.length) en.push(`Its architectural style is ${enList(sEn)}.`);

  const parts = byProp(facts, "part_of");
  // 多すぎると読みにくいので3つまで
  const pJa = labelsJa(parts).slice(0, 3); const pEn = labelsEn(parts).slice(0, 3);
  if (pJa.length) { use(parts); ja.push(`「${pJa.join("」「")}」に含まれます。`); }
  if (pEn.length) en.push(`It is part of ${enList(pEn)}.`);

  return { ja: ja.join(""), en: en.join(" "), factIds: [...used] };
}

/** 観光で訪ねる場所ではないもの（今は無い・閉館した・ふだんの仕事の建物）。地図に入れない理由を返す。文化財の指定があるものは入れる */
const WORKING_BUILDING = new Set(["放送局", "オフィスビル", "日本の小学校", "日本の中学校", "日本の高等学校", "国立大学", "公共図書館", "研究所", "刑務所", "日本の拘置所"]);
/** 出来事（事故・合戦・空襲・行事など）。OSM の碑などの点に、出来事の Wikidata の印が付いていることがある */
const EVENT_TYPE = new Set(["戦闘", "航空事故", "原子力災害", "列車脱線事故", "バス事故", "土砂災害", "年中行事", "市街地空爆"]);
export function notAVisitPlace(typeLabelsJa: string[], kind: Kind, hasHeritage: boolean): string | null {
  if (typeLabelsJa.some((x) => EVENT_TYPE.has(x))) return "出来事（場所ではない）";
  if (hasHeritage) return null;
  const t = typeLabelsJa.join(" ");
  if (/廃止された博物館/.test(t)) return "閉館した博物館";
  if (/現存しない組織/.test(t)) return "今は無い施設";
  // 城跡は、建物が無くても訪ねる場所なので入れる
  if (/破壊・解体された/.test(t) && kind !== "castle") return "今は無い建物";
  if (typeLabelsJa.length && typeLabelsJa.every((x) => WORKING_BUILDING.has(x))) return "ふだんの仕事の建物";
  return null;
}

/** 種類（神社・寺など）を、Wikidata の分類の名前と OSM のタグから決める */
export function detectKind(typeLabelsJa: string[], osmTags: Record<string, string>): Kind {
  const t = typeLabelsJa.join(" ");
  const religion = osmTags.religion;
  // グスク：沖縄の城（首里城など）。「城」の字を含まない
  if (/城|グスク/.test(t)) return "castle";
  if (/寺|院|仏教/.test(t) || religion === "buddhist") return "temple";
  if (/神社|神宮|大社|稲荷|八幡|天満宮/.test(t) || religion === "shinto") return "shrine";
  if (/庭園|公園/.test(t) || osmTags.leisure === "garden") return "garden";
  if (/博物館|美術館|資料館/.test(t) || osmTags.tourism === "museum" || osmTags.tourism === "gallery") return "museum";
  // 道の駅・温泉・足湯（Wikidata の種類の名前で決める）。公園・博物館でもあるもの（瀬戸大橋記念公園など）は、
  // 歩いて回れるので、上の公園・博物館のほうを先にする（道の駅は歩くルートに入れないため）
  if (/道の駅/.test(t)) return "roadside";
  if (/温泉|足湯/.test(t)) return "onsen";
  return "spot";
}
