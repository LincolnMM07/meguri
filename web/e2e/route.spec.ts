// ブラウザで実際に押して確かめる：地名で探す → ルートを作る → 名所を足す・外す → もっと見る
// サーバーと倉庫の答えは mock.ts で決めてある（開発用のサーバーは、このテストのために立てる）
import type { Page } from "@playwright/test";
import { test, expect, openApp, NAMES } from "./mock";

/** 「沖縄」で探して候補の1番目から歩き始め、②人気の場所・③2時間にして、ルートを作る */
async function makeOkinawaRoute(page: Page) {
  await openApp(page);
  await page.locator('.tab[data-tab="route"]').click();
  await page.locator("#geo-q").fill("沖縄");
  await page.locator("#geo-btn").click();
  await expect(page.locator("#geo-results .geo-hit")).toHaveCount(7);
  await page.locator("#geo-results .geo-hit").first().click();
  await page.locator("#step-what").getByRole("button", { name: "人気の場所", exact: true }).click();
  await page.locator("#step-time").getByRole("button", { name: "2時間", exact: true }).click();
  await page.locator("#route-form button[type=submit]").click();
  await expect(page.locator(".route-tab")).toHaveCount(3);
}

const stopsList = (page: Page) => page.locator("ol.stops > li");

test.describe("ルートの作り方（地名→②→③→ルート）", () => {
  test("地名で「沖縄」を探すと7件が出て、「もっと見る」で全部見られる", async ({ page }) => {
    await openApp(page);
    await page.locator('.tab[data-tab="route"]').click();
    await page.locator("#geo-q").fill("沖縄");
    await page.locator("#geo-btn").click();
    const hits = page.locator("#geo-results .geo-hit");
    await expect(hits).toHaveCount(7);
    const more = page.locator("#geo-results .more-hits");
    await expect(more).toHaveText("もっと見る（あと9件）");
    await more.click();
    await expect(hits).toHaveCount(16);
    await expect(more).toHaveCount(0);
  });

  test("候補を選び、②③を決めると、3つの案（王道・穴場・ゆったり）が出る", async ({ page }) => {
    await makeOkinawaRoute(page);
    await expect(page.locator(".route-tab")).toHaveText(["王道", "穴場", "ゆったり"].map((x) => new RegExp(x)));
    // 1案目（王道）の名所が、出発地点から順に出る
    await expect(stopsList(page)).toHaveCount(3);
    await expect(stopsList(page).first()).toContainText(NAMES.first);
  });

  test("「＋追加」で名所が1つ増え、時間が変わる（時間をこえるときは確認が出て、OK で入る）", async ({ page }) => {
    await makeOkinawaRoute(page);
    const before = (await page.locator(".route-tab.active small").textContent()) ?? "";
    let asked = "";
    page.once("dialog", (d) => { asked = d.message(); void d.accept(); });
    await page.locator("#sec-nearby .add-stop").first().click();
    await expect(stopsList(page)).toHaveCount(4);
    expect(asked).toContain("こえます");
    await expect(page.locator("ol.stops")).toContainText(NAMES.nearbyFirst);
    // 時間の目安（合計）が変わる
    await expect(page.locator(".route-tab.active small")).not.toHaveText(before);
  });

  test("時間をこえる「＋追加」で確認にキャンセルすると、名所は増えない", async ({ page }) => {
    await makeOkinawaRoute(page);
    let asked = false;
    page.once("dialog", (d) => { asked = true; void d.dismiss(); });
    await page.locator("#sec-nearby .add-stop").first().click();
    expect(asked).toBe(true);
    await expect(stopsList(page)).toHaveCount(3);
    await expect(page.locator("ol.stops")).not.toContainText(NAMES.nearbyFirst);
  });

  test("「✕ 外す」で名所が1つ減り、外した名所は近くの名所の一覧に戻る", async ({ page }) => {
    await makeOkinawaRoute(page);
    await page.locator(".remove-stop").first().click();
    await expect(stopsList(page)).toHaveCount(2);
    await expect(page.locator("#sec-nearby")).toContainText(NAMES.first);
  });

  test("近くの名所の「もっと見る」は、読み終えると歩ける範囲の外の名所を聞き直す", async ({ page }) => {
    await makeOkinawaRoute(page);
    const nearby = page.locator("#sec-nearby .nb-name");
    await expect(nearby).toHaveCount(12);
    await page.locator("#near-more").click();
    await expect(nearby).toHaveCount(15);
    // 次は、歩ける範囲の外の名所も出すように、同じ条件で聞き直す（nearbyWide: true）
    const asked = page.waitForRequest((req) => req.url().endsWith("/api/routes") && req.method() === "POST" && req.postDataJSON()?.nearbyWide === true);
    await page.locator("#near-more").click();
    await asked;
    await expect(nearby).toHaveCount(18);
    await expect(page.locator("#sec-nearby")).toContainText(NAMES.wideFirst);
  });

  test("「ルートを作る」が押せないときは、理由がボタンのすぐ上に出て、①②を決めると消える", async ({ page }) => {
    await openApp(page);
    await page.locator('.tab[data-tab="route"]').click();
    const why = page.locator("#make-why");
    const make = page.locator("#route-form button[type=submit]");
    await expect(make).toBeDisabled();
    await expect(why).toBeVisible();
    await expect(why).toContainText("①");
    await page.locator("#geo-q").fill("沖縄");
    await page.locator("#geo-btn").click();
    await page.locator("#geo-results .geo-hit").first().click();
    await expect(why).toContainText("②");
    await page.locator("#step-what").getByRole("button", { name: "人気の場所", exact: true }).click();
    // ③ は、はじめから3時間が選ばれているので、②まで決めれば押せる
    await expect(page.locator("#step-time").getByRole("button", { name: "3時間", exact: true })).toHaveClass(/\bon\b/);
    await expect(why).toBeHidden();
    await expect(make).toBeEnabled();
  });

  test("歩くペースは、ボタンを押したときだけ変わる（矢印キーやほかの操作では変わらない）", async ({ page }) => {
    await openApp(page);
    await page.locator('.tab[data-tab="route"]').click();
    await page.locator("#geo-q").fill("沖縄");
    await page.locator("#geo-btn").click();
    await page.locator("#geo-results .geo-hit").first().click();
    await page.locator("#step-what").getByRole("button", { name: "人気の場所", exact: true }).click();
    const summary = page.locator("#step-time details.more > summary");
    await summary.click();
    await expect(summary).toContainText("普通");
    // ペースのボタンに移って、矢印キー・Tab を押しても、ペースは変わらない
    await page.locator("#step-time").getByRole("button", { name: "普通", exact: true }).focus();
    for (const key of ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Tab"]) await page.keyboard.press(key);
    await page.locator("#step-time").getByRole("button", { name: "2時間", exact: true }).click();
    await expect(page.locator("#step-time details.more > summary")).toContainText("普通");
    // ボタンを押したときは変わり、見出しにすぐ出る
    await page.locator("#step-time details.more > summary").click();
    await page.locator("#step-time").getByRole("button", { name: "ゆっくり", exact: true }).click();
    await expect(page.locator("#step-time details.more > summary")).toContainText("ゆっくり");
  });

  test("上の名所の検索欄は、8件のあとに「もっと見る」で残りを出す", async ({ page }) => {
    await openApp(page);
    await page.locator("#search").fill("沖縄");
    const results = page.locator("#search-results button[data-id]");
    await expect(results).toHaveCount(8);
    const more = page.locator("#search-results .more-hits");
    await expect(more).toHaveText("もっと見る（あと2件）");
    await more.click();
    await expect(results).toHaveCount(10);
  });
});

test.describe("携帯の大きさ（375×812）", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("同じ流れで、ルートの3案が出て、名所を外せる", async ({ page }) => {
    await makeOkinawaRoute(page);
    await expect(page.locator(".route-tab").first()).toBeVisible();
    await page.locator(".remove-stop").first().click();
    await expect(stopsList(page)).toHaveCount(2);
  });
});
