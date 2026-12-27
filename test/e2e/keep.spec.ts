import { expect, test, type Page } from "@playwright/test";
import { load, menu, tpl } from "./helpers";

/** 名前ごとの、画面上の文字の位置 */
const places = (page: Page) => page.evaluate(() => {
  const paper = document.querySelector(".canvas svg")!.getBoundingClientRect();
  return Object.fromEntries([...document.querySelectorAll(".canvas [data-id] text[fill]")].map((t) => {
    const r = t.getBoundingClientRect();
    return [t.textContent!, [Math.round(r.x - paper.x), Math.round(r.y - paper.y)]];
  }));
});
const same = (before: Record<string, number[]>, after: Record<string, number[]>) => {
  for (const [name, p] of Object.entries(before)) if (after[name]) expect.soft(after[name], name).toEqual(p);
};

test("ファイル追加・ユーザー表示・サブネット追加削除で、位置が変わらない", async ({ page }) => {
  await load(page, tpl("P02"));
  const icon = page.locator(".canvas [data-id] image").first();
  const b = (await icon.boundingBox())!;
  await page.mouse.move(b.x + 10, b.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 90, b.y + 130, { steps: 5 });
  await page.mouse.up();
  const start = await places(page);
  const user = page.getByLabel("ユーザーを表示");
  for (let i = 0; i < 2; i++) {
    await page.locator("summary", { hasText: "ツール" }).click();
    await user.click();
    await page.locator("summary", { hasText: "ツール" }).click();
    same(start, await places(page));
  }
  const pick = (name: string) => page.locator(".types").getByRole("button", { name, exact: true }).click();
  const add = async (value: string, name: string, place?: string) => {
    await pick(value);
    if (place) await page.getByLabel("場所").selectOption({ label: place });
    await page.getByLabel("名前（省略可）").fill(name);
    await page.getByRole("button", { name: "追加する" }).click();
  };
  await add("VPC", "社内");
  await add("プライベートサブネット", "app", "VPC 社内");
  await add("EC2", "web", "app");
  same(start, await places(page));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "appを削除" }).click();
  same(start, await places(page));
  await page.locator('input[type="file"]').setInputFiles(tpl("P06"));
  await page.waitForTimeout(300);
  same(start, await places(page));
  await menu(page, "配置をリセット");
});
