import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        // 地図の部品（MapLibre・PMTiles）は、めぐりのコードと別のファイルにする。
        // めぐりを直しても地図の部品は変わらないので、ブラウザに残っている分をそのまま使える
        manualChunks: { maplibre: ["maplibre-gl"], pmtiles: ["pmtiles"] },
      },
    },
    // MapLibre はそれだけで約 1MB（圧縮して約 280KB）あり、これより小さくできないので、注意の線を上げる
    chunkSizeWarningLimit: 1100,
  },
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    // 開発中は /api を Hono（8787）に回す。本番では CloudFront が Lambda に回す
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 8787}` },
  },
});
