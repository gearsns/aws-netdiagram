import { expect, test } from "@playwright/test";
import { load, tpl } from "./helpers";

test("名前で検索して、Enter で画面内に表示し、Esc で解除する", async ({ page }) => {
  await load(page, tpl("P02"));
  const search = page.getByRole("textbox", { name: "名前で検索" });
  await page.locator(".canvas").evaluate((el) => el.scrollTo(el.scrollWidth, el.scrollHeight));
  await search.fill("handler");
  await expect(page.locator('.canvas g[data-id][opacity="0.25"]').first()).toBeAttached();
  await search.press("Enter");
  await expect(page.getByRole("status", { name: "検索結果" })).toHaveText(/^1\//);
  await expect(page.locator(".canvas g[data-id]").filter({ hasText: "Handler" }).first()).toBeInViewport();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(page.locator("aside.right .picked")).toContainText("Handler");
});

test("呼び出し元・先をクリックすると、その資源を選んで表示する", async ({ page }) => {
  await load(page, tpl("P02"));
  await page.locator(".canvas g[data-id]").filter({ hasText: "Handler" }).first().click();
  const link = page.locator("aside.right .rows button.link").first();
  const name = await link.textContent();
  await page.locator(".canvas").evaluate((el) => el.scrollTo(el.scrollWidth, el.scrollHeight));
  await link.click();
  await expect(page.locator("aside.right .picked")).toContainText(name!);
  await expect(page.locator(".flash")).toBeInViewport();
});
