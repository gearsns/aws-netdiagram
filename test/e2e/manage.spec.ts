import { expect, test } from "@playwright/test";
import { load, tpl } from "./helpers";

test("コメントと手で追加した資源を、右のプロパティで管理できる", async ({ page }) => {
  await load(page, tpl("P02"));
  const right = page.locator("aside.right");
  await page.getByRole("button", { name: "コメントを追加" }).click();
  await right.getByLabel("本文").fill("確認する");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await expect(right.getByLabel("コメントの本文")).toHaveValue("確認する");
  await page.locator(".canvas [data-note]").click();
  await expect(right.getByLabel("本文")).toHaveValue("確認する");
  await right.getByRole("button", { name: "コメントを削除" }).click();
  await expect(page.locator(".canvas [data-note]")).toHaveCount(0);

  await page.locator(".types").getByRole("button", { name: "SQS", exact: true }).click();
  await page.getByRole("button", { name: "追加する" }).click();
  await right.getByRole("button", { name: "この資源を削除" }).click();
  await expect(right.getByRole("heading", { name: "手で追加した資源（0件）" })).toBeVisible();
});
