import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { diagram, download, load, tpl, menu, tool } from "./helpers";

const json = (name: string, body: unknown) => ({ name, mimeType: "application/json", buffer: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)) });
const box = (page: import("@playwright/test").Page, name: string) => page.locator(".canvas g[data-id]").filter({ has: page.locator("text", { hasText: new RegExp(`^${name}$`) }) });

test("U01 YAML のテンプレートは読み込み、壊れたファイルはエラー表示", async ({ page }) => {
  await load(page, json("ok.yaml", "Resources:\n  A:\n    Type: AWS::S3::Bucket\n"));
  await expect(page.locator(".canvas svg")).toBeVisible();
  await load(page, json("bad.json", "{"));
  await expect(page.getByRole("alert")).toHaveText("bad.json はJSONやYAMLとして読めません。");
});

test("U02 描けるものがないJSONはエラー表示", async ({ page }) => {
  await load(page, json("empty.template.json", { Resources: {} }));
  await expect(page.getByRole("alert")).toHaveText("描けるリソースが見つかりません。");
});

test("U03 manifest / tree / assets は読み飛ばす", async ({ page }) => {
  await load(page, [json("P02.template.json", readFileSync(tpl("P02")[0], "utf8")), json("manifest.json", "x"), json("tree.json", "x"), json("P02.assets.json", "x")]);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".files")).toHaveText("P02");
});

test("U04 選択で強調、Esc で解除", async ({ page }) => {
  await load(page, tpl("P02"));
  await box(page, "ApiAcl").click();
  await expect(box(page, "Table")).toHaveAttribute("opacity", "0.25");
  await expect(box(page, "Api")).not.toHaveAttribute("opacity");
  await page.keyboard.press("Escape");
  await expect(box(page, "Table")).not.toHaveAttribute("opacity");
});

test("U05 ドラッグで移動して元に戻す", async ({ page }) => {
  await load(page, tpl("P02"));
  const rect = box(page, "Table").locator("rect");
  const before = (await rect.boundingBox())!;
  await page.getByLabel("スナップ").uncheck(); // 移動量をそのまま確かめる
  await page.mouse.move(before.x + 100, before.y + 20);
  await page.mouse.down();
  await page.mouse.move(before.x + 100, before.y + 220, { steps: 5 });
  await page.mouse.up();
  expect((await rect.boundingBox())!.y).toBeCloseTo(before.y + 200, 0);
  await menu(page, "配置をリセット");
  expect((await rect.boundingBox())!.y).toBeCloseTo(before.y, 0);
});

test("U06 ズーム", async ({ page }) => {
  await load(page, tpl("P02"));
  await page.getByRole("button", { name: "＋" }).click();
  await expect(page.locator("output")).toHaveText("120%");
  await page.getByRole("button", { name: "100%" }).click();
  await expect(page.locator("output")).toHaveText("100%");
});

test("U07 プロパティから線を追加", async ({ page }) => {
  await load(page, tpl("P02"));
  await page.locator(".types").getByRole("button", { name: "SQS", exact: true }).click();
  await page.getByLabel("名前（省略可）").fill("my-queue");
  await page.getByRole("button", { name: "追加する" }).click();
  await box(page, "Handler").click();
  await page.getByLabel("呼び出し先を追加").selectOption({ label: "my-queue（SQS）" });
  expect((await diagram(page)).edges).toContain("Lambda:Handler -> SQS:my-queue");
});

test("U08 SVG 保存には強調と倍率が入らない", async ({ page }) => {
  await load(page, tpl("P02"));
  const plain = await download(page, "SVGを保存");
  await box(page, "ApiAcl").click();
  await page.getByRole("button", { name: "＋" }).click();
  expect(await download(page, "SVGを保存")).toBe(plain);
});

test("U09 すべて消す", async ({ page }) => {
  await load(page, tpl("P02"));
  await menu(page, "すべて消す");
  await expect(page.locator(".canvas svg")).toHaveCount(0);
  await expect(page.locator("button", { hasText: "SVGを保存" })).toBeDisabled();
});

test("U10 名前のHTMLは実行されない / 外部通信しない", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => { if (!/^(http:\/\/localhost:4173|data:|blob:)/.test(r.url())) external.push(r.url()); });
  await load(page, json("x.template.json", { Resources: { B: { Type: "AWS::S3::Bucket", Properties: { BucketName: "<img src=x>" } } } }));
  await expect(page.locator(".canvas img")).toHaveCount(0);
  await expect(page.locator(".canvas")).toContainText("<img src=x>");
  expect(external).toEqual([]);
});

test("U11 AWS CLI の出力を読み込む", async ({ page }) => {
  await load(page, [
    json("vpcs.json", { Vpcs: [{ VpcId: "vpc-1", CidrBlock: "10.0.0.0/16" }] }),
    json("subnets.json", { Subnets: [{ SubnetId: "subnet-1", VpcId: "vpc-1", CidrBlock: "10.0.0.0/24", AvailabilityZone: "ap-northeast-1a" }] }),
    json("route-tables.json", { RouteTables: [{ VpcId: "vpc-1", Associations: [{ Main: true }], Routes: [{ GatewayId: "igw-1" }] }] }),
    json("instances.json", { Reservations: [{ Instances: [{ InstanceId: "i-1", VpcId: "vpc-1", SubnetId: "subnet-1" }] }] }),
  ]);
  const d = await diagram(page);
  expect(d.of("EC2")[0].parents).toEqual(["subnet-1", "ap-northeast-1a", "VPC vpc-1"]);
  expect(d.of("subnet-1")[0].fill).toBe("#e7f4e4");
});

const undo = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "元に戻す", exact: true });
const redo = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "やり直す" });

test("U12 ドラッグを元に戻す / やり直す（キー操作）", async ({ page }) => {
  await load(page, tpl("P02"));
  const rect = box(page, "Table").locator("rect");
  const y = async () => Math.round((await rect.boundingBox())!.y);
  const start = (await rect.boundingBox())!;
  const before = await y();
  await page.mouse.move(start.x + 60, start.y + 20);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 220, { steps: 5 });
  await page.mouse.up();
  const after = await y();
  expect(after).toBeGreaterThan(before + 150);
  await page.keyboard.press("Control+z"); // 1回のドラッグは1回で戻る
  expect(await y()).toBe(before);
  await page.keyboard.press("Control+y");
  expect(await y()).toBe(after);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+Shift+Z");
  expect(await y()).toBe(after);
});

test("U13 全消去・手で追加した線・ユーザー表示を元に戻す", async ({ page }) => {
  await load(page, tpl("P02"));
  await page.locator(".types").getByRole("button", { name: "SQS", exact: true }).click();
  await page.getByLabel("名前（省略可）").fill("my-queue");
  await page.getByRole("button", { name: "追加する" }).click();
  await box(page, "Handler").click();
  await page.getByLabel("呼び出し先を追加").selectOption({ label: "my-queue（SQS）" });
  await (await tool(page, "ユーザーを表示")).uncheck();
  await menu(page, "すべて消す");
  await undo(page).click();
  await expect(page.getByLabel("ユーザーを表示")).not.toBeChecked();
  await expect(box(page, "my-queue")).toHaveCount(1);
  await undo(page).click();
  await expect(page.getByLabel("ユーザーを表示")).toBeChecked();
  await undo(page).click();
  expect((await diagram(page)).edges).not.toContain("Lambda:Handler -> SQS:my-queue");
  await undo(page).click();
  await expect(box(page, "my-queue")).toHaveCount(0);
  await redo(page).click();
  await redo(page).click();
  expect((await diagram(page)).edges).toContain("Lambda:Handler -> SQS:my-queue");
});

test("U14 クリックだけでは履歴が増えず、新しい操作でやり直しは消える", async ({ page }) => {
  await page.goto("/");
  await expect(undo(page)).toBeDisabled();
  await load(page, tpl("P02"));
  await box(page, "Table").click();
  await undo(page).click(); // 戻るのは読み込みだけ
  await expect(page.locator(".canvas svg")).toHaveCount(0);
  await expect(redo(page)).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles(tpl("P11"));
  await expect(redo(page)).toBeDisabled();
});

type P = import("@playwright/test").Page;
const lambdas = async (p: P) => (await diagram(p)).of("Lambda").map((n) => n.name).sort();
const row = (p: P, name: string) => p.locator(".canvas g[data-member]", { hasText: name });
async function drag(p: P, from: import("@playwright/test").Locator, dx: number, dy: number) {
  const r = (await from.boundingBox())!;
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 });
  await p.mouse.up();
}

test("U15 同じ接続の Lambda は名前順にまとまり、線が減る", async ({ page }) => {
  await load(page, tpl("P15"));
  expect(await lambdas(page)).toEqual(["audit", "f1,f2,f3"]);
  const to = async () => (await diagram(page)).edges.filter((e) => !e.startsWith("User")).length;
  expect(await to()).toBe(3); // Topic -> まとめ、まとめ -> Table、Topic -> audit
  await (await tool(page, "同じ接続はまとめる")).uncheck();
  expect(await lambdas(page)).toEqual(["audit", "f1", "f2", "f3"]);
  expect(await to()).toBe(7);
});

test("U16 引き出すと個別に、戻すと合体する。元に戻すもできる", async ({ page }) => {
  await load(page, tpl("P15"));
  await drag(page, row(page, "f2"), 260, 60);
  expect(await lambdas(page)).toEqual(["audit", "f1,f3", "f2"]);
  await drag(page, box(page, "f2").locator("image"), -260, -60);
  expect(await lambdas(page)).toEqual(["audit", "f1,f2,f3"]);
  await undo(page).click();
  expect(await lambdas(page)).toEqual(["audit", "f1,f3", "f2"]);
  await undo(page).click();
  expect(await lambdas(page)).toEqual(["audit", "f1,f2,f3"]);
});

test("U17 全部引き出して、2つを重ねると合体する", async ({ page }) => {
  await load(page, tpl("P15"));
  await drag(page, row(page, "f1"), 260, 0);
  await drag(page, row(page, "f2"), 260, 160);
  expect(await lambdas(page)).toEqual(["audit", "f1", "f2", "f3"]);
  const a = (await box(page, "f1").locator("image").boundingBox())!;
  const b = (await box(page, "f2").locator("image").boundingBox())!;
  await drag(page, box(page, "f2").locator("image"), a.x - b.x, a.y - b.y);
  expect(await lambdas(page)).toEqual(["audit", "f1,f2", "f3"]);
});

test("U18 接続が違っても同じ種類ならドッキングする", async ({ page }) => {
  await load(page, tpl("P15"));
  await drag(page, row(page, "f2"), 260, 0);
  const a = (await box(page, "audit").locator("image").boundingBox())!;
  const b = (await box(page, "f2").locator("image").boundingBox())!;
  await drag(page, box(page, "f2").locator("image"), a.x - b.x, a.y - b.y);
  expect(await lambdas(page)).toEqual(["audit,f2", "f1,f3"]);
  // まとめた箱の名前を選ぶと、その1件の行だけが強調される
  await row(page, "f2").click();
  await expect(row(page, "f2").locator("rect")).toHaveAttribute("fill", "#ffe8cc");
  await expect(row(page, "audit")).toHaveAttribute("opacity", "0.35");
});

test("U19 組から引き出した2つを重ねても、残りは巻き込まない", async ({ page }) => {
  await load(page, tpl("P15"));
  await drag(page, row(page, "f1"), 260, 0);
  await drag(page, row(page, "f2"), 260, 160);
  const a = (await box(page, "f1").locator("image").boundingBox())!;
  const b = (await box(page, "f2").locator("image").boundingBox())!;
  await drag(page, box(page, "f2").locator("image"), a.x - b.x, a.y - b.y);
  await menu(page, "配置をリセット");
  expect(await lambdas(page)).toEqual(["audit", "f1,f2,f3"]);
});

/** 資源の箱が、それを含むはずの枠からはみ出している数 */
const outside = async (p: P, name: string, frame: string) => {
  const r = (await box(p, name).locator("rect").first().boundingBox())!;
  const f = (await p.locator(".canvas g[data-id]").filter({ has: p.locator("text", { hasText: new RegExp(`^${frame}$`) }) }).first().locator("rect").first().boundingBox())!;
  return [r.x < f.x, r.y < f.y, r.x + r.width > f.x + f.width, r.y + r.height > f.y + f.height].filter(Boolean).length;
};

for (const [dir, dx, dy] of [["右下", 300, 200], ["左上", -120, -40]] as const)
  test(`U20 中のアイコンを${dir}へ動かすと、枠が広がって囲み続ける`, async ({ page }) => {
    await load(page, tpl("P15"));
    const icon = box(page, "audit").locator("image");
    const before = (await icon.boundingBox())!;
    await drag(page, icon, dx, dy);
    const after = (await icon.boundingBox())!;
    expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThan(30);
    expect(await outside(page, "audit", "Lambda")).toBe(0);
  });

test("U30 テンプレートから推定した線をプロパティで削除できる", async ({ page }) => {
  await load(page, tpl("P02"));
  const before = (await diagram(page)).edges.length;
  await box(page, "Handler").click();
  await page.locator("aside.right .rows button", { hasText: "削除" }).first().click();
  expect((await diagram(page)).edges.length).toBeLessThan(before);
});
