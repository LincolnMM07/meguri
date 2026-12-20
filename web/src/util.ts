// 小さな道具（文字の書き出し・色・距離など）。画面の状態には触らない
import { getLang } from "./i18n";

export const KIND_COLOR: Record<string, string> = {
  shrine: "#c0392b", temple: "#7a5230", castle: "#2c3e50", garden: "#2e7d32", museum: "#6a1b9a", onsen: "#d35400", roadside: "#00838f", spot: "#546e7a",
};
export const ROUTE_COLOR: Record<string, string> = { classic: "#c0392b", hidden: "#1e6f8e", relaxed: "#6b8e23" };

export const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
/** http(s) のリンクだけを通す（javascript: などを防ぐ） */
export const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "#");
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const nameOf = (p: { name_ja: string; name_en: string | null }) => (getLang() === "en" ? p.name_en ?? p.name_ja : p.name_ja);

/** 区画の大きさ（度）。ingest/src/load.ts の CELL と同じ */
export const cellKey = (lat: number, lon: number, size: number) => `${Math.floor(lat / size)}_${Math.floor(lon / size)}`;
export const metersTo = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const p = Math.PI / 180;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.sin((b.lat - a.lat) * p / 2) ** 2 + Math.cos(a.lat * p) * Math.cos(b.lat * p) * Math.sin((b.lon - a.lon) * p / 2) ** 2));
};
