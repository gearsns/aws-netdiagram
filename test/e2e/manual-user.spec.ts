import { expect, test } from "@playwright/test";
import { diagram, load, tpl } from "./helpers";

test("手で追加した WAF と API Gateway には、利用者を自動でつながない", async ({ page }) => {
  await load(page, tpl("P02"));
  const before = (await diagram(page)).edges;
  for (const type of ["WAF", "API Gateway"]) {
    await page.locator(".types").getByRole("button", { name: type, exact: true }).click();
    await page.getByRole("button", { name: "追加する" }).click();
  }
  const after = await diagram(page);
  expect(after.of("API Gateway").map((n) => n.name)).toContain("API Gateway 1");
  expect(after.edges).toEqual(before);
});
