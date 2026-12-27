import { expect, test } from "@playwright/test";

test("ヘルプから使い方マニュアルを画面内に開ける", async ({ page }) => {
  await page.goto("/");
  await page.locator("details.menu summary", { hasText: "ヘルプ" }).click();
  await page.getByRole("button", { name: "使い方マニュアル" }).click();
  const manual = page.getByRole("dialog", { name: "使い方マニュアル" });
  await expect(manual.locator("img").first()).toBeVisible();
  expect(await manual.locator("img").evaluateAll((list) => list.every((i) => (i as HTMLImageElement).src.startsWith("data:")))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(manual).toBeHidden();
});
