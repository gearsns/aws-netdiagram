import { expect, test } from "@playwright/test";
import { diagram, FILL, load, tpl, type Node, tool } from "./helpers";

test.afterEach(async ({ page }, info) => {
  await info.attach("diagram", { body: await page.screenshot(), contentType: "image/png" });
});

const fills = (ns: Node[]) => ns.map((n) => n.fill).sort();

test("P01 3層VPC: サブネット種別と配置", async ({ page }) => {
  await load(page, tpl("P01"));
  const d = await diagram(page);
  const subnets = d.nodes.filter((n) => n.title.includes("Subnet"));
  expect(fills(subnets)).toEqual([FILL.public, FILL.public, FILL.private, FILL.private, FILL.private, FILL.private].sort());
  // 箱の直近の親（サブネット）の名前で配置を確かめる
  const where = (title: string) => d.of(title).map((n) => n.parents[0]?.match(/(Web|App|Data)Subnet\d/)?.[0]).sort();
  expect(where("NAT Gateway")).toEqual(["WebSubnet1"]);
  // ロードバランサーは VPC 直下に1つだけ
  expect(d.of("Load Balancer").map((n) => n.parents[0])).toEqual([expect.stringMatching(/^VPC /)]);
  expect(where("EC2")).toEqual(["AppSubnet1"]);
  expect(where("RDS")).toEqual(["DataSubnet1"]);
  expect(d.of("Internet Gateway")).toHaveLength(1);
  // S3（Gateway型）はVPC直下、Secrets Manager（Interface型）は2サブネット
  expect(d.of("VPC Endpoint").map((n) => n.name).sort()).toEqual(["s3", "secretsmanager", "secretsmanager"]);
});

test("P02 WAF -> API Gateway -> Lambda -> DynamoDB", async ({ page }) => {
  await load(page, tpl("P02"));
  const d = await diagram(page);
  expect(d.edges).toEqual([
    "API Gateway:Api -> Lambda:Handler",
    "Lambda:Handler -> DynamoDB:Table",
    "User:利用者 -> WAF:ApiAcl",
    "WAF:ApiAcl -> API Gateway:Api",
  ]);
});

test("P03 非同期・イベント系の接続", async ({ page }) => {
  await load(page, tpl("P03"));
  const d = await diagram(page);
  expect(d.edges).toEqual([
    "CloudFront:Cdn -> S3:Site",
    "EventBridge:Cron -> Step Functions:Flow",
    "S3:Uploads -> Lambda:OnUpload",
    "SNS:Topic -> SQS:Queue",
    "SQS:Queue -> Lambda:Worker",
    "Step Functions:Flow -> Lambda:Worker",
    "User:利用者 -> CloudFront:Cdn",
  ]);
  // CDK が自動で作る補助 Lambda は出ない
  expect(d.of("Lambda").map((n) => n.name).sort()).toEqual(["OnUpload", "Worker"]);
});

test("P04 スタック間参照: 両方読み込むと解決する", async ({ page }) => {
  await load(page, tpl("P04Net", "P04App"));
  const d = await diagram(page);
  expect(d.of("Lambda")).toHaveLength(1);
  expect(d.of("Lambda")[0].parents[0]).toContain("PrivateSubnet1");
});

test("P04 スタック間参照: 空の「定義なし」VPC枠が出ない", async ({ page }) => {
  await load(page, tpl("P04Net", "P04App"));
  const d = await diagram(page);
  expect(d.nodes.filter((n) => n.title.includes("定義なし"))).toEqual([]);
});

for (const title of ["EC2", "RDS"])
  test(`P08 スタック間参照: ${title} がVPC外に重複せず、サブネット内だけに描かれる`, async ({ page }) => {
    await load(page, tpl("P08Net", "P08App"));
    const d = await diagram(page);
    expect(d.of(title)).toHaveLength(1);
    for (const n of d.of(title)) expect(n.parents[0]).toContain("Subnet");
  });

test("P01 Internet Gateway の名前にファイル名が出ない", async ({ page }) => {
  await load(page, tpl("P01"));
  const d = await diagram(page);
  expect(d.of("Internet Gateway")[0].name).not.toContain(".json");
});

test("P04 スタック間参照: 片方だけでもエラーにしない", async ({ page }) => {
  await load(page, tpl("P04App"));
  const d = await diagram(page);
  expect(d.of("Lambda")).toHaveLength(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("P05 リージョン間参照: WAF -> CloudFront", async ({ page }) => {
  await load(page, tpl("P05Waf", "P05Web"));
  const d = await diagram(page);
  expect(d.edges).toContain("WAF:EdgeAcl -> CloudFront:Cdn");
});

test("P06 定義のない既存VPCは仮の枠になる", async ({ page }) => {
  await load(page, tpl("P06"));
  const d = await diagram(page);
  expect(d.of("Lambda")[0].parents.at(-1)).toContain("定義なし");
  expect(fills(d.nodes.filter((n) => n.title === "subnet-0123"))).toEqual([FILL.unknown]);
});

test("P07 Batch と ASG の配置", async ({ page }) => {
  await load(page, tpl("P07"));
  const d = await diagram(page);
  const where = (title: string) => d.of(title).map((n) => n.parents[0]?.match(/(Public|Isolated)Subnet\d/)?.[0]).sort();
  expect(where("Auto Scaling")).toEqual(["PublicSubnet1", "PublicSubnet2"]);
  // Batch の箱は、サブネット内の計算環境と、VPC外のジョブキュー
  expect(where("Batch").filter(Boolean)).toEqual(["IsolatedSubnet1", "IsolatedSubnet2"]);
});

test("P09 WAF -> Amplify -> API Gateway -> Lambda と Cognito", async ({ page }) => {
  await load(page, tpl("P09"));
  expect((await diagram(page)).edges).toEqual([
    "API Gateway:Api -> Lambda:Backend",
    "Amplify:Web -> API Gateway:Api",
    "Cognito:Users -> Lambda:PreSignUp",
    "User:利用者 -> WAF:WebAcl",
    "WAF:WebAcl -> Amplify:Web",
  ]);
});

test("P10 HTTP API / DynamoDB Streams / SNS / Secrets Manager", async ({ page }) => {
  await load(page, tpl("P10"));
  const d = await diagram(page);
  expect(d.edges).toEqual([
    "API Gateway:Http -> Lambda:Writer",
    "DynamoDB:Orders -> Lambda:Stream",
    "Lambda:Writer -> DynamoDB:Orders",
    "SNS:Alerts -> Lambda:Notify",
    "User:利用者 -> API Gateway:Http",
  ]);
  expect(d.of("Secrets Manager").map((n) => n.name)).toEqual(["ApiKey"]);
});

test("P11 ALB と Auto Scaling の配置", async ({ page }) => {
  await load(page, tpl("P11"));
  const d = await diagram(page);
  expect(d.of("Load Balancer")).toHaveLength(1);
  expect(d.of("Auto Scaling")).toHaveLength(2);
});

test("P11 Aurora が VPC のサブネット内に描かれる", async ({ page }) => {
  await load(page, tpl("P11"));
  expect((await diagram(page)).of("RDS")[0].parents[0]).toContain("PrivateSubnet1");
});

test("P11 通常の Auto Scaling は fck-nat と表示しない", async ({ page }) => {
  await load(page, tpl("P11"));
  expect((await diagram(page)).of("fck-nat (ASG)")).toHaveLength(0);
});

test("P12 ECS と ElastiCache がサブネット内に描かれる", async ({ page }) => {
  await load(page, tpl("P12"));
  const d = await diagram(page);
  for (const title of ["ECS", "ElastiCache"]) {
    expect(d.of(title)).toHaveLength(2);
    for (const n of d.of(title)) expect(n.parents[0]).toContain("PrivateSubnet");
  }
});

test("P13 fck-nat とノード型 ElastiCache", async ({ page }) => {
  await load(page, tpl("P13"));
  const d = await diagram(page);
  expect(d.of("fck-nat (ASG)")).toHaveLength(2);
  expect(d.of("Auto Scaling")).toHaveLength(0);
  expect(d.of("ElastiCache")).toHaveLength(1);
  expect(d.of("ElastiCache")[0].parents[0]).toContain("IsolatedSubnet1");
});

// 同じ資源が複数サブネットにあると線も複数になるので、重複を除いて比べる
const links = async (page: Parameters<typeof diagram>[0]) => [...new Set((await diagram(page)).edges)];

test("P11 CloudFront -> ALB -> Auto Scaling の線", async ({ page }) => {
  await load(page, tpl("P11"));
  expect(await links(page)).toEqual([
    "CloudFront:Cdn -> Load Balancer:Alb16C2F182",
    "Load Balancer:Alb16C2F182 -> Auto Scaling:Web/ASG",
    "User:利用者 -> CloudFront:Cdn",
  ]);
  expect((await diagram(page)).edges).toHaveLength(4); // ユーザー、CloudFront から1本ずつ、ALB から各 AZ へ1本ずつ
});

test("P12 ALB -> ECS の線", async ({ page }) => {
  await load(page, tpl("P12"));
  expect(await links(page)).toEqual(["Load Balancer:Alb16C2F182 -> ECS:Service/Service", "User:利用者 -> Load Balancer:Alb16C2F182"]);
});

test("P14 別スタックの ALB -> EC2 / Lambda の線", async ({ page }) => {
  await load(page, tpl("P14Net", "P14App"));
  expect(await links(page)).toEqual([
    "Load Balancer:Alb16C2F182 -> EC2:P14App/Server",
    "Load Balancer:Alb16C2F182 -> Lambda:Api",
  ]);
});

for (const stacks of [["P01"], ["P02"], ["P03"], ["P04Net", "P04App"], ["P05Waf", "P05Web"], ["P07"], ["P08Net", "P08App"], ["P09"], ["P10"], ["P11"], ["P12"], ["P14Net", "P14App"]])
  test(`${stacks.join("+")} 線が無関係の箱を横切らない`, async ({ page }) => {
    await load(page, tpl(...stacks));
    const hits = await page.locator(".canvas svg").evaluate((svg) => {
      // 資源の箱はアイコン（image）を持つ
      const boxes = [...svg.querySelectorAll("g[data-id]")].filter((g) => g.querySelector("image")).map((g) => g.querySelector("rect")!.getBBox());
      return [...svg.querySelectorAll<SVGPathElement>(":scope > path")].flatMap((path) => {
        const length = path.getTotalLength();
        const points = Array.from({ length: 401 }, (_, i) => path.getPointAtLength((length * i) / 400));
        // 線の両端の箱は、アイコンまで線が入るので除く
        const has = (r: DOMRect, q: DOMPoint) => q.x >= r.x - 1 && q.x <= r.x + r.width + 1 && q.y >= r.y - 1 && q.y <= r.y + r.height + 1;
        const others = boxes.filter((r) => !has(r, points[0]) && !has(r, points[400]));
        return others.filter((r) => points.some((q) => q.x > r.x + 1 && q.x < r.x + r.width - 1 && q.y > r.y + 1 && q.y < r.y + r.height - 1)).map(() => path.getAttribute("d"));
      });
    });
    expect(hits).toEqual([]);
  });

test("ユーザーは外からの入口につながる（WAF があれば WAF へ）", async ({ page }) => {
  const users = async (...stacks: string[]) => {
    await load(page, tpl(...stacks));
    return [...new Set((await diagram(page)).edges.filter((e) => e.startsWith("User:")).map((e) => e.split(" -> ")[1]))].sort();
  };
  expect(await users("P02")).toEqual(["WAF:ApiAcl"]);
  expect(await users("P09")).toEqual(["WAF:WebAcl"]);
  expect(await users("P11")).toEqual(["CloudFront:Cdn"]); // ALB は CloudFront の後ろ
  expect(await users("P12")).toEqual(["Load Balancer:Alb16C2F182"]); // インターネット向け
  expect(await users("P14Net", "P14App")).toEqual([]); // 内部 ALB だけ
});

test("ユーザーの表示は切り替えられる", async ({ page }) => {
  await load(page, tpl("P02"));
  await (await tool(page, "ユーザーを表示")).uncheck();
  expect((await diagram(page)).of("User")).toHaveLength(0);
});

test("配置は左から右: ユーザー → CloudFront → ALB → Auto Scaling", async ({ page }) => {
  await load(page, tpl("P11"));
  const x = async (name: string) => (await page.locator(".canvas g[data-id]", { hasText: name }).last().boundingBox())!.x;
  const xs = [await x("利用者"), await x("Cdn"), await x("Alb16C2F182"), await x("Web/ASG")];
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
});

test("線はすべて縦横（曲線は角の丸めだけ）", async ({ page }) => {
  await load(page, tpl("P03"));
  const paths = await page.locator(".canvas svg > path").evaluateAll((es) => es.map((e) => e.getAttribute("d")!));
  expect(paths.length).toBeGreaterThan(0);
  for (const d of paths) expect(d).toMatch(/^M[^A-Za-z]+(L[^A-Za-z]+(Q[^A-Za-z]+)?)+$/);
});

for (const stacks of [["P01"], ["P11"], ["P12"], ["P14Net", "P14App"]])
  test(`${stacks.join("+")} 線が枠の見出しの文字を横切らない`, async ({ page }) => {
    await load(page, tpl(...stacks));
    const hits = await page.locator(".canvas svg").evaluate((svg) => {
      const texts = [...svg.querySelectorAll<SVGGElement>("g[data-id]")].filter((g) => !g.querySelector("image"))
        .flatMap((g) => [...g.querySelectorAll("text")].map((t) => t.getBBox())).filter((r) => r.width > 0);
      return [...svg.querySelectorAll<SVGPathElement>(":scope > path")].flatMap((path) => {
        const length = path.getTotalLength();
        const points = Array.from({ length: 801 }, (_, i) => path.getPointAtLength((length * i) / 800));
        return texts.filter((r) => points.some((q) => q.x > r.x && q.x < r.x + r.width && q.y > r.y && q.y < r.y + r.height)).map(() => path.getAttribute("d"));
      });
    });
    expect(hits).toEqual([]);
  });
