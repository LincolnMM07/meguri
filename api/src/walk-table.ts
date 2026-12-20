// 道のりの表（ingest の OSRM で作った、名所どうしの道に沿った距離）を使って、歩く時間を出す。
// 表にない組（出発地点を含む）は、今の目安（直線×1.3）のままにする。
import { SPEED_KMH, straightLineWalk, type Pace, type WalkTime } from "./route.js";

/** 「出発の名所ID|到着の名所ID」→ 道に沿った距離（m） */
export type WalkPairs = Map<string, number>;

export function walkPairsFrom(list: Array<{ from: string; to: string; m: number }>): WalkPairs {
  const map: WalkPairs = new Map();
  for (const x of list) map.set(`${x.from}|${x.to}`, x.m);
  return map;
}

/** 表を使う歩く時間。名所どうしは表の道のり（向きは逆でもよい）、表になければ直線×1.3 */
export function tableWalk(pairs: WalkPairs, pace: Pace): WalkTime {
  const fallback = straightLineWalk(pace);
  return (a, b) => {
    if (a.id && b.id) {
      const m = pairs.get(`${a.id}|${b.id}`) ?? pairs.get(`${b.id}|${a.id}`);
      if (m !== undefined) return { meters: m, minutes: (m / 1000 / SPEED_KMH[pace]) * 60 };
    }
    return fallback(a, b);
  };
}
