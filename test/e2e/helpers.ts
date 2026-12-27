import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// 固定のテストデータ。テスト実行時に cdk synth はしない
export const tpl = (...stacks: string[]) => stacks.map((s) => resolve("test/fixtures", `${s}.template.json`));

export async function load(page: Page, files: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0]) {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(files);
  await expect(page.locator(".canvas svg, [role=alert]").first()).toBeVisible();
}

export async function tool(page: Page, label: string) {
  const summary = page.locator("details.menu summary", { hasText: "ツール" });
  if (!(await page.getByLabel(label).isVisible())) await summary.click();
  return page.getByLabel(label);
}

export async function menu(page: Page, button: string) {
  const name = button === "配置をリセット" ? "ツール" : "ファイル";
  await page.locator("details.menu summary", { hasText: name }).click();
  await page.getByRole("button", { name: button }).click();
}

export async function download(page: Page, button: string) {
  const [d] = await Promise.all([page.waitForEvent("download"), menu(page, button)]);
  return readFile(await d.path(), "utf8");
}

export type Node = { id: string; title: string; name: string; fill: string; parents: string[] };

/** draw.io の保存内容を、箱（親の名前つき）と線（"元 -> 先"）に変換する */
export async function diagram(page: Page) {
  const xml = await download(page, "draw.ioを保存");
  const raw = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    return [...doc.querySelectorAll("mxCell")].map((c) => ({
      id: c.getAttribute("id")!, value: c.getAttribute("value") ?? "", parent: c.getAttribute("parent") ?? "",
      style: c.getAttribute("style") ?? "", source: c.getAttribute("source"), target: c.getAttribute("target"),
    }));
  }, xml);
  const byId = new Map(raw.map((c) => [c.id, c]));
  const nodes: Node[] = raw.filter((c) => c.value).map((c) => {
    const [title, ...names] = c.value.split("\n");
    const name = names.join(","); // まとめた箱は名前をカンマでつなぐ
    const parents: string[] = [];
    for (let p = byId.get(c.parent); p?.value; p = byId.get(p.parent)) parents.push(p.value.split("\n")[0]);
    return { id: c.id, title, name, fill: c.style.match(/fillColor=(#\w+)/)?.[1] ?? "", parents };
  });
  const label = (id: string) => { const n = nodes.find((x) => x.id === id)!; return `${n.title}:${n.name}`; };
  const edges = raw.filter((c) => c.source).map((c) => `${label(c.source!)} -> ${label(c.target!)}`).sort();
  // of() は資源の箱だけ（同じ見出しの列の枠は name が空なので除く）
  return { nodes, edges, of: (title: string) => nodes.filter((n) => n.title === title && n.name) };
}

export const FILL = { public: "#e7f4e4", private: "#e3f0f8", unknown: "#f0f1f3" };
