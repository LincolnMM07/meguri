import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    // 開発中は /api を Hono（8787）に回す。本番では CloudFront が API Gateway に回す
    proxy: { "/api": "http://localhost:8787" },
  },
});
