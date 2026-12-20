// 画面のテスト（ブラウザでボタンを押して確かめる）の設定。実行は `npm run e2e -w web`
import { defineConfig } from "@playwright/test";

// 開発用のサーバーの番号。5173 は手元の別の dev サーバーが使っていることがあるので、ずらしてある
const PORT = 5179;

export default defineConfig({
  testDir: "e2e",
  // テストは、サーバーも倉庫も使わない（mock.ts で答えを決めている）ので、速く・並べて動かす
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  timeout: 30_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    locale: "ja-JP",
    // 手元では、このパソコンに入っている Google Chrome を使う（chromium のダウンロードが要らない）。
    // GitHub の自動チェックでは、`npx playwright install chromium` で入れた chromium を使う（E2E_BUNDLED=1）
    channel: process.env.E2E_BUNDLED ? undefined : "chrome",
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    // 同じ番号の dev サーバーが立っていれば、それを使う（手元の確かめを速くするため）
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
