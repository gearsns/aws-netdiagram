// マニュアル用の画像を docs/images に撮る: pnpm screenshots
import { test, type Page } from "@playwright/test";
import { load, tpl } from "../test/e2e/helpers";

const out = (name: string) => `docs/images/${name}.png`;
const boxes = (page: Page) => page.locator(".canvas g[data-id]");
const fit = (page: Page) => page.getByRole("button", { name: "全体表示" }).click();

test.use({ viewport: { width: 1280, height: 800 }, locale: "ja-JP" });

test("開始画面", async ({ page }) => {
  await page.goto("/");
  await page.screenshot({ path: out("start") });
});

test("構成図とメニュー", async ({ page }) => {
  await load(page, tpl("P01"));
  await fit(page);
  await page.screenshot({ path: out("overview") });
  await page.locator("details.menu summary", { hasText: "ファイル" }).click();
  await page.screenshot({ path: out("menu-file"), clip: { x: 0, y: 0, width: 640, height: 300 } });
});

test("プロパティ", async ({ page }) => {
  await load(page, tpl("P02"));
  await fit(page);
  await boxes(page).filter({ hasText: "ApiAcl" }).click();
  await page.screenshot({ path: out("properties") });
});

test("コメントのメニュー", async ({ page }) => {
  await load(page, tpl("P02"));
  await fit(page);
  await page.getByRole("button", { name: "コメントを追加" }).click();
  await page.locator(".canvas").getByText("コメント", { exact: true }).click({ button: "right" });
  await page.screenshot({ path: out("comment") });
});

test("ドラッグで追加", async ({ page }) => {
  await load(page, tpl("P01"));
  await fit(page);
  await page.locator(".types").getByRole("button", { name: "EC2", exact: true }).hover();
  await page.mouse.down();
  const target = (await boxes(page).filter({ hasText: "AppSubnet2" }).boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
  await page.mouse.move(target.x + target.width / 2 + 2, target.y + target.height / 2);
  await page.screenshot({ path: out("drag-add") });
  await page.mouse.up();
});

test("右クリックメニュー", async ({ page }) => {
  await load(page, tpl("P02"));
  await fit(page);
  await boxes(page).filter({ hasText: "Handler" }).click({ button: "right" });
  await page.screenshot({ path: out("object-menu") });
});

test("名前で検索", async ({ page }) => {
  await load(page, tpl("P02"));
  await fit(page);
  const search = page.getByRole("textbox", { name: "名前で検索" });
  await search.fill("handler");
  await search.press("Enter");
  await page.waitForTimeout(1800);
  await page.screenshot({ path: out("search") });
});
