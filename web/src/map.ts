// 地図の本体と、現在地のボタン
import maplibregl from "maplibre-gl";
import { Protocol } from "pmtiles";

/** 地図に描く名所の点は PMTiles（1つのファイルの、見ている場所の部分だけを読む）。ingest/src/pmtiles.ts で作る */
maplibregl.addProtocol("pmtiles", new Protocol().tile);
/** これより寄ったら全部の名所（層 spots）、引いているときは人気の上位だけ（層 overview）。pmtiles.ts の PM_ZOOM.detail と同じ */
export const DETAIL_ZOOM = 12;
/** 名所の点の地図の層（押したときの動きは、どちらも同じ） */
export const SPOT_LAYERS = ["spots-overview", "spots"] as const;

// ---- 地図 ----
export const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty", // 無料・キー不要の地図（© OpenStreetMap contributors）
  center: [135.781, 35.004],
  zoom: 14,
  attributionControl: false,
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Wikidata (CC0) / Wikipedia (CC BY-SA)" }), "bottom-right");
export const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true });
map.addControl(geolocate, "top-right");
