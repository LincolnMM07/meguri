// 画面の状態（地図・名所・ルートで共有する）と、ルートの条件
import * as api from "./api";

/**
 * 出発地点の候補は、対応している地域の駅（meta.json の starts）。位置は仕入れのときに OpenStreetMap から引いたもの。
 * "gps"・"map"・"spot" 以外のキーは、その駅のキー
 */
export type StartKey = string;
export const preset = (key: string) => state.meta?.starts.find((s) => s.key === key);

export const state = {
  meta: null as api.Meta | null,
  /** 読んだ区画のスポット（区画のキー → スポット） */
  cells: new Map<string, GeoJSON.Feature<GeoJSON.Point, api.SpotProps>[]>(),
  cellLoading: new Map<string, Promise<void>>(),
  spots: new Map<string, api.SpotProps & { lat: number; lon: number }>(),
  hidden: new Set<string>(),           // "Q123:ja"
  selected: null as string | null,
  /** 本当の現在地（スタンプにだけ使う）。テスト用のタップでも決められる */
  me: null as { lat: number; lon: number } | null,
  /** 現在地の誤差（m）。パソコンはネットの接続から出すので、何十km もずれることがある */
  meAcc: Infinity,
  /** ユーザーが登録した聖地（見えている範囲の分） */
  userSpots: new Map<number, api.UserSpot>(),
  selectedUser: null as number | null,
  /** 聖地を登録する画面を開いているか */
  registering: false,
  devPick: false,
  /** 現在地を手で決めた（テスト用のタップ）。GPS の更新で上書きしない */
  manualStart: false,
  /** ルートの出発地点。現在地とは別に持つ（家にいても、京都の旅の計画ができるように） */
  // 地域の情報を読むまでの仮の値（読んだら、地図の真ん中にいちばん近い駅にする）
  start: { key: "", lat: 35.004, lon: 135.781, name: null } as {
    key: StartKey; lat: number; lon: number; name: api.Bilingual | null; placeId?: string;
  },
  /** 地図をタップして出発地点を決める待ち */
  pickStart: false,
  /** 現在地を出発地点にする待ち（GPS の答えを待っている） */
  waitGpsStart: false,
  routes: [] as api.Route[],
  activeRoute: 0,
  routeNotice: null as api.Bilingual | null,
  routeEstimate: null as api.Bilingual | null,
  /** 歩ける範囲にないときの、近い順の場所（押すとそこから作る） */
  suggest: [] as api.Suggest[],
  /** ルートに入らなかった近くの名所（「＋追加」で入れられる） */
  nearby: [] as api.Nearby[],
  /** スタンプを押した名所（ルートの名所に 🔴 を付ける。着いたときの自動スタンプを2回押さないため） */
  stamped: new Set<string>(),
  /** 「近くの食事」を押した名所（カフェ・レストランの一覧を、その名所の近くに切りかえる） */
  foodFocus: null as string | null,
  /** 「この近くの名所」を押した名所（近くの名所の一覧を、その名所から近い順に切りかえる） */
  nearFocus: null as string | null,
  /** 近くの名所の一覧に出す数（「もっと見る」で12ずつ増やす） */
  nearShow: 12,
  /** 歩ける範囲の外の名所も読んだか（「もっと見る」で1回だけ読む） */
  nearWide: false,
  /** スタンプを押した日（スタンプの印に出す） */
  stampDate: new Map<string, string>(),
  /** 次に名所の画面を出すとき、スタンプを押す動きを見せる名所 */
  stampAnim: null as string | null,
  /** テスト用の現在地（地図タップや meguriTest.setMe）を使っているとき。スタンプは画面に出すだけで、記録しない */
  testLoc: false,
  suggestTitle: null as api.Bilingual | null,
  /**
   * どこをめぐるか（①）：none＝まだ決めていない、nation＝全国から選ぶ（②に合う場所を人気の順に出す）、
   * place＝その地域の名所から始める（作品の場所から始めたときなど）、gps＝現在地から歩く、
   * exact＝選んだ駅・地名・名所から歩く（探した候補・名所の「ここから出発」・一覧から選んだとき）、
   * work＝スキップ（場所が分からない作品の舞台めぐり。②の作品の舞台から始める）
   */
  area: "none" as "none" | "nation" | "work" | "place" | "gps" | "exact",
  /** 必ず1番目に寄る名所（一覧から選んだ場所など） */
  firstId: null as string | null,
};
/** ②（何を見たい）を自分で選んだか。選ぶまで次の問いとルートを作るボタンは押せない。
 *  ③（何時間）は、はじめから3時間を選んだ状態にする（中の値と、ボタンの見た目をそろえる） */
export const chosen = { what: false, time: true };
export const stepOk = () => ({ where: state.area !== "none", what: chosen.what, time: chosen.time });

// ---- ルート ----
export const form = { theme: "", work: "", minutes: 180, pace: "normal", avoidCrowds: false };
