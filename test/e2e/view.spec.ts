import { expect, test } from "@playwright/test";
import { load, tpl } from "./helpers";

test("まとめた箱の列数と文字数を変えられる", async ({ page }) => {
  await load(page, tpl("P15"));
  const box = page.locator(".canvas [data-id]:has([data-member])").first();
  const size = async () => (await box.locator("rect").first().boundingBox())!;
  await box.locator("[data-member]", { hasText: "f1" }).click();
  await page.getByLabel("名前を変更").fill("abcdefghij");
  await page.getByLabel("名前を変更").press("Enter");
  const before = await size();
  await box.locator("image").click();
  await page.getByLabel("列数").selectOption("2");
  const two = await size();
  expect(two.width).toBeGreaterThan(before.width);
  expect(two.height).toBeLessThan(before.height);
  expect([two.x, two.y]).toEqual([before.x, before.y]);
  await page.getByLabel("名前の文字数").fill("5");
  await page.getByLabel("名前の文字数").press("Enter");
  await expect(box.locator("[data-member] text").first()).toHaveText(/^.{4}…$/);
});

test("端へドラッグすると自動でスクロールし、箱がポインタについてくる", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await load(page, tpl("P02"));
  const canvas = page.locator(".canvas"), c = (await canvas.boundingBox())!;
  const icon = page.locator(".canvas [data-id] image").first(), b = (await icon.boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + 20);
  await page.mouse.down();
  const to = { x: c.x + c.width - 5, y: c.y + c.height - 40 };
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.waitForTimeout(1500); // ポインタは止めたまま
  const scrolled = await canvas.evaluate((e) => [e.scrollLeft, e.scrollTop]);
  expect(scrolled[0]).toBeGreaterThan(300);
  expect(scrolled[1]).toBeGreaterThan(300);
  await page.mouse.up(); // 離すまでスクロールが続くので、離してから測る
  const after = (await icon.boundingBox())!;
  expect(Math.abs(after.x + 20 - to.x)).toBeLessThan(30);
  expect(Math.abs(after.y + 20 - to.y)).toBeLessThan(30);
});
