import { expect, test } from "@playwright/test";
import { readFileSync } from "fs";
import { load, tpl } from "./helpers";

test("awsdac の YAML を保存して読み直しても、箱と線が変わらない", async ({ page }) => {
  await load(page, tpl("P11"));
  const shape = async () => [await page.locator(".canvas g[data-id]").count(), await page.locator(".canvas path[fill=none]").count()];
  await expect(page.locator(".canvas g[data-id]").first()).toBeVisible();
  const before = await shape();
  await page.locator("details.menu summary", { hasText: "ファイル" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "awsdac (YAML) を保存" }).click()]);
  const buffer = readFileSync((await file.path())!);
  await page.reload();
  await load(page, { name: "network.yaml", mimeType: "text/yaml", buffer });
  await expect.poll(shape).toEqual(before);
});
