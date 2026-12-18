// 開発用：Node でそのまま動かす
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createPool } from "./db.js";

loadEnv({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });
const port = Number(process.env.API_PORT ?? 8787);
const app = createApp(createPool(), { checkinRadiusM: Number(process.env.CHECKIN_RADIUS_M ?? 50) });
serve({ fetch: app.fetch, port }, () => console.log(`Meguri API: http://localhost:${port}/api/health`));
