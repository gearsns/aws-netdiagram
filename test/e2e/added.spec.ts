import { expect, test } from "@playwright/test";
import { diagram, load, tpl } from "./helpers";

test("VPC とユーザーを追加し、名前を変更できる", async ({ page }) => {
  await load(page, tpl("P02"));
  const pick = (name: string) => page.locator(".types").getByRole("button", { name, exact: true }).click();
  const add = async (value: string, name: string) => {
    await pick(value);
    await page.getByLabel("名前（省略可）").fill(name);
    await page.getByRole("button", { name: "追加する" }).click();
  };
  await add("VPC", "社内");
  await add("User", "管理者");
  await pick("EC2");
  await page.getByLabel("場所").selectOption({ label: "VPC 社内" });
  await page.getByLabel("名前（省略可）").fill("web");
  await page.getByRole("button", { name: "追加する" }).click();

  await page.keyboard.press("Escape");
  const input = page.getByLabel("webの名前");
  await input.fill("batch-server");
  await input.press("Enter");

  const d = await diagram(page);
  expect(d.of("User").map((n) => n.name)).toContain("管理者");
  expect(d.of("EC2").find((n) => n.name === "batch-server")?.parents).toContain("VPC 社内");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "社内を削除" }).click();
  const after = await diagram(page);
  expect(after.of("EC2").find((n) => n.name === "batch-server")?.parents).toEqual([]);
});

test("サブネットを追加し、読み込んだ資源の名前を変更できる", async ({ page }) => {
  await load(page, tpl("P02"));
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
  let d = await diagram(page);
  expect(d.of("EC2")[0].parents).toEqual(["app", "AZ-1", "VPC 社内"]);

  await page.locator(".canvas [data-id]", { hasText: "Handler" }).last().click();
  const input = page.getByLabel("名前を変更");
  await input.fill("受付");
  await input.press("Enter");
  d = await diagram(page);
  expect(d.of("Lambda")[0].name).toBe("受付");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "appを削除" }).click();
  d = await diagram(page);
  expect(d.of("EC2")[0].parents).toEqual(["VPC 社内"]);
});
