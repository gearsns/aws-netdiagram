import { expect, test } from "@playwright/test";
import { load, tpl } from "./helpers";

const json = (name: string, data: unknown) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });

test("テンプレートの ALB は、受け付ける範囲とセキュリティグループを表示する", async ({ page }) => {
  await load(page, tpl("P11"));
  await page.locator(".canvas [data-id]", { hasText: "Load Balancer" }).locator("image").first().click();
  const right = page.locator("aside.right");
  await expect(right).toContainText("受け付ける範囲: TCP 80 ← 0.0.0.0/0");
  await expect(right).toContainText("TCP 80 → SG");
});

test("テンプレートの WAF のルールを表示する", async ({ page }) => {
  await load(page, [json("w.template.json", { Resources: {
    Ips: { Type: "AWS::WAFv2::IPSet", Properties: { Name: "office", Addresses: ["203.0.113.0/24"] } },
    Acl: { Type: "AWS::WAFv2::WebACL", Properties: { Name: "acl", DefaultAction: { Block: {} }, Rules: [
      { Name: "common", Priority: 2, OverrideAction: { None: {} }, Statement: { ManagedRuleGroupStatement: { VendorName: "AWS", Name: "AWSManagedRulesCommonRuleSet" } } },
      { Name: "office", Priority: 1, Action: { Allow: {} }, Statement: { IPSetReferenceStatement: { Arn: { "Fn::GetAtt": ["Ips", "Arn"] } } } },
    ] } },
  } })]);
  await page.locator(".canvas [data-id]", { hasText: "WAF" }).locator("image").first().click();
  const right = page.locator("aside.right");
  await expect(right).toContainText("当たらないとき: Block");
  await expect(right).toContainText("1. office [Allow] IPセット office: 203.0.113.0/24");
  await expect(right).toContainText("2. common [グループの動作] マネージドルール AWS / AWSManagedRulesCommonRuleSet");
});

test("AWS CLI の出力から、WAF のルールと EC2 のセキュリティグループを表示する", async ({ page }) => {
  await load(page, [
    json("waf.json", { WebACL: { Id: "a1", Name: "cli-acl", DefaultAction: { Allow: {} }, Rules: [
      { Name: "rate", Priority: 0, Action: { Block: {} }, Statement: { RateBasedStatement: { Limit: 1000, AggregateKeyType: "IP" } } },
    ] } }),
    json("ec2.json", { Reservations: [{ Instances: [{ InstanceId: "i-1", SecurityGroups: [{ GroupId: "sg-1" }] }] }] }),
    json("sg.json", { SecurityGroups: [{ GroupId: "sg-1", GroupName: "web", IpPermissions: [{ IpProtocol: "tcp", FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: "10.0.0.0/8" }] }], IpPermissionsEgress: [] }] }),
  ]);
  const right = page.locator("aside.right");
  await page.locator(".canvas [data-id]", { hasText: "cli-acl" }).locator("image").first().click();
  await expect(right).toContainText("0. rate [Block] レート制限 1000 回 / 300 秒");
  await page.locator(".canvas [data-id]", { hasText: "i-1" }).locator("image").first().click();
  await expect(right).toContainText("TCP 22 ← 10.0.0.0/8");
});
