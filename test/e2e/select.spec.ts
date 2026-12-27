import { expect, test, type Page } from "@playwright/test";
import { diagram, load, tpl } from "./helpers";

const box = (page: Page, name: string) => page.locator(".canvas g[data-id]").filter({ has: page.getByText(name, { exact: true }) });
const rect = async (page: Page, name: string) => (await box(page, name).locator("rect").first().boundingBox())!;
const picked = (page: Page) => page.locator("rect[data-picked]");
const palette = (page: Page, name: string) => page.locator(".types").getByRole("button", { name, exact: true });

test("Shift＋クリックで複数選択して、まとめて動かし、元に戻す", async ({ page }) => {
  await load(page, tpl("P02"));
  await box(page, "Api").click();
  await box(page, "Table").click({ modifiers: ["Shift"] });
  await expect(picked(page)).toHaveCount(2);
  const before = [await rect(page, "Api"), await rect(page, "Table")];
  await page.mouse.move(before[0].x + 10, before[0].y + 10);
  await page.mouse.down();
  await page.mouse.move(before[0].x + 10, before[0].y + 110, { steps: 5 });
  await page.mouse.up();
  for (const [i, name] of ["Api", "Table"].entries()) expect((await rect(page, name)).y).toBeCloseTo(before[i].y + 100, 0);
  await page.keyboard.press("Control+z");
  expect((await rect(page, "Api")).y).toBeCloseTo(before[0].y, 0);
});

test("余白のドラッグで範囲選択、Ctrl+A ですべて選択", async ({ page }) => {
  await load(page, tpl("P02"));
  const svg = (await page.locator(".canvas svg").boundingBox())!;
  await page.mouse.move(svg.x + 2, svg.y + 2);
  await page.mouse.down();
  await page.mouse.move(svg.x + svg.width - 2, svg.y + svg.height - 2, { steps: 5 });
  await page.mouse.up();
  await expect(picked(page)).toHaveCount(5);
  await page.keyboard.press("Escape");
  await expect(picked(page)).toHaveCount(0);
  await page.keyboard.press("Control+a");
  await expect(picked(page)).toHaveCount(5);
});

test("右クリックで複製と削除", async ({ page }) => {
  await load(page, tpl("P02"));
  await box(page, "Table").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /削除/ })).toBeEnabled();
  await page.getByRole("menuitem", { name: /複製/ }).click();
  await expect(box(page, "Table コピー")).toBeVisible();
  await box(page, "Table コピー").click({ button: "right" });
  await page.getByRole("menuitem", { name: /削除/ }).click();
  await expect(box(page, "Table コピー")).toHaveCount(0);
});

test("ドラッグ＆ドロップした場所の VPC・サブネットに追加する", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator(".canvas");
  await palette(page, "VPC").dragTo(canvas, { targetPosition: { x: 100, y: 100 } });
  const vpc = (await box(page, "VPC 1").locator("rect").first().boundingBox())!;
  const at = async (x: number, y: number) => { const c = (await canvas.boundingBox())!; return { x: x - c.x, y: y - c.y }; };
  await palette(page, "パブリックサブネット").dragTo(canvas, { targetPosition: await at(vpc.x + 40, vpc.y + 60) });
  const subnet = await rect(page, "Public 1");
  await palette(page, "EC2").dragTo(canvas, { targetPosition: await at(subnet.x + subnet.width / 2, subnet.y + 60) });
  await palette(page, "Lambda").dragTo(canvas, { targetPosition: await at(vpc.x + 500, vpc.y + 100) });
  const inside = async (name: string, outer: string) => {
    const a = await rect(page, name), b = await rect(page, outer);
    return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
  };
  expect(await inside("EC2 1", "Public 1")).toBe(true);
  expect(await inside("Lambda 1", "VPC 1")).toBe(false);
  // 見た目だけでなく、置き場所として登録されている
  const d = await diagram(page);
  expect(d.of("EC2")[0].parents.join()).toContain("Public 1");
  expect(d.of("Lambda")[0].parents).toEqual([]);
});
