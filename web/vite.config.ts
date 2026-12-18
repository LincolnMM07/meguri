import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    // 開発中は /api を Hono（8787）に回す。本番では CloudFront が Lambda に回す
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 8787}` },
  },
});
