// 仕入れる範囲。最初は京都・東山。広げるときはここを足すだけ
export const AREAS = {
  higashiyama: { name_ja: "京都・東山", name_en: "Higashiyama, Kyoto", south: 34.985, west: 135.765, north: 35.030, east: 135.800 },
} as const;
export type AreaId = keyof typeof AREAS;
export const DEFAULT_AREA: AreaId = "higashiyama";
