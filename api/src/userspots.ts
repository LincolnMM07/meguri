/**
 * ユーザーが登録する聖地の決まり。確認する人がいないので、間違いや迷惑は「隠す」側に倒す。
 * 端末の番号や GPS はごまかせるので、「ここだった」の数は「確認」ではなく、ただの数として出す。
 */
export const USER_SPOT = {
  radiusM: 100,          // 「ここだった・違った」を押せるのは、この距離まで
  perDay: 5,             // 1台が1日に登録できる数
  dupM: 30,              // 同じ作品で、この距離に登録があれば、新しくは作らない
  hideNot: 2,            // 「違った」がこの数になったら隠す
  maxName: 40, maxEpisode: 20,
} as const;

export const REPORT_REASONS = ["private", "forbidden", "wrong", "bad_name"] as const;

/** 場所の名前として受け付けるか（URL・メール・電話番号・制御文字は受け付けない） */
export function cleanName(raw: unknown, max: number): string | null {
  const s = String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!s || s.length > max) return null;
  if (/[\u0000-\u001f<>]/.test(s)) return null;
  if (/https?:|www\.|\.(com|net|jp|org|io)\b|@/i.test(s)) return null;
  if (/\d[\d\- ]{8,}\d/.test(s)) return null;
  return s;
}

/** 票から、見せるかどうかを決める */
export function hideByVotes(not: number): boolean {
  return not >= USER_SPOT.hideNot;
}
