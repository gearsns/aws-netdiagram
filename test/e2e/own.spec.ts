// 自分のプロジェクトの cdk.out を読み込む確認: CDK_OUT=/path/to/cdk.out pnpm test:own
import { expect, test } from "@playwright/test";
import { readdirSync } from "node:fs";
import { diagram, load } from "./helpers";

test("指定した cdk.out を全部読み込める", async ({ page }, info) => {
  test.skip(!process.env.CDK_OUT, "CDK_OUT を指定したときだけ実行");
  const out = process.env.CDK_OUT!;
  const files = readdirSync(out).filter((f) => f.endsWith(".template.json")).map((f) => `${out}/${f}`);
  expect(files.length).toBeGreaterThan(0);
  await load(page, files);
  await expect(page.getByRole("alert")).toHaveCount(0);
  const d = await diagram(page);
  await info.attach("nodes-edges", { body: JSON.stringify({ nodes: d.nodes, edges: d.edges }, null, 2), contentType: "application/json" });
  await page.getByRole("button", { name: "全体表示" }).click();
  await info.attach("diagram", { body: await page.screenshot(), contentType: "image/png" });
});
