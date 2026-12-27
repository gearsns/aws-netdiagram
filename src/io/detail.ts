/* eslint-disable @typescript-eslint/no-explicit-any */
// プロパティに出す WAF のルールとセキュリティグループ。図の形には影響しない

export type Info = { summary: string[]; sections: { title: string; rows: string[] }[] };

type Cfn = {
  of: (type: string) => { id: string; p: any }[];
  ref: (v: any) => string | undefined;
  str: (v: any) => string | undefined;
  add: (key: string, v: any) => void;
  prefix: string;
};

/** テンプレートの値を、AWS CLI の出力と同じ形にする */
export function cfnDetails({ of, ref, str, add, prefix }: Cfn) {
  const value = (v: any): string | undefined => str(v) ?? (v?.["Fn::GetAtt"]?.[1] === "CidrBlock" ? "VPC の CIDR" : v === undefined ? undefined : ref(v) ?? "不明（テンプレートから値が分からない）");
  const permission = (r: any) => {
    const sg = r.SourceSecurityGroupId ?? r.DestinationSecurityGroupId;
    const list = r.SourcePrefixListId ?? r.DestinationPrefixListId;
    return {
      IpProtocol: String(str(r.IpProtocol) ?? r.IpProtocol), FromPort: str(r.FromPort) ?? r.FromPort, ToPort: str(r.ToPort) ?? r.ToPort,
      IpRanges: r.CidrIp ? [{ CidrIp: value(r.CidrIp) }] : [], Ipv6Ranges: r.CidrIpv6 ? [{ CidrIpv6: value(r.CidrIpv6) }] : [],
      UserIdGroupPairs: sg ? [{ GroupId: ref(sg) ?? "参照先SG" }] : [], PrefixListIds: list ? [{ PrefixListId: value(list) }] : [],
    };
  };
  for (const { id, p } of of("EC2::SecurityGroup"))
    add("SecurityGroups", {
      GroupId: id, GroupName: str(p.GroupName) ?? id.slice(prefix.length), fromTemplate: true,
      IpPermissions: (p.SecurityGroupIngress ?? []).map(permission), IpPermissionsEgress: (p.SecurityGroupEgress ?? []).map(permission),
    });
  for (const [type, side] of [["EC2::SecurityGroupIngress", "IpPermissions"], ["EC2::SecurityGroupEgress", "IpPermissionsEgress"]] as const)
    for (const { p } of of(type)) add("SgRules", { group: ref(p.GroupId), side, rule: permission(p) });

  // 資源に付いているセキュリティグループ
  const use = (id: string, groups: any) => { if (Array.isArray(groups) && groups.length) add("SgUse", [id, groups.map((g) => ref(g) ?? "参照先SG")]); };
  const byId = (type: string) => new Map(of(type).map((x) => [x.id, x.p]));
  const templates = byId("EC2::LaunchTemplate"), configs = byId("AutoScaling::LaunchConfiguration"), clusters = byId("RDS::DBCluster");
  const launch = (spec: any) => {
    const data = templates.get(ref(spec?.LaunchTemplateId) ?? "")?.LaunchTemplateData;
    return data?.SecurityGroupIds ?? data?.NetworkInterfaces?.[0]?.Groups;
  };
  for (const { id, p } of of("EC2::Instance")) use(id, p.SecurityGroupIds ?? p.NetworkInterfaces?.[0]?.GroupSet ?? launch(p.LaunchTemplate));
  for (const { id, p } of of("AutoScaling::AutoScalingGroup"))
    use(id, launch(p.LaunchTemplate ?? p.MixedInstancesPolicy?.LaunchTemplate?.LaunchTemplateSpecification) ?? configs.get(ref(p.LaunchConfigurationName) ?? "")?.SecurityGroups);
  for (const { id, p } of of("ElasticLoadBalancingV2::LoadBalancer")) use(id, p.SecurityGroups);
  for (const { id, p } of of("Lambda::Function")) use(id, p.VpcConfig?.SecurityGroupIds);
  for (const { id, p } of of("ECS::Service")) use(id, p.NetworkConfiguration?.AwsvpcConfiguration?.SecurityGroups);
  for (const { id, p } of of("RDS::DBInstance")) use(id, p.VPCSecurityGroups ?? clusters.get(ref(p.DBClusterIdentifier) ?? "")?.VpcSecurityGroupIds);
  for (const { id, p } of of("EC2::VPCEndpoint")) use(id, p.SecurityGroupIds);
  for (const type of ["ElastiCache::ServerlessCache", "ElastiCache::ReplicationGroup"]) for (const { id, p } of of(type)) use(id, p.SecurityGroupIds);
  for (const { id, p } of of("ElastiCache::CacheCluster")) use(id, p.VpcSecurityGroupIds);
  for (const { id, p } of of("Batch::ComputeEnvironment")) use(id, p.ComputeResources?.SecurityGroupIds);

  for (const { id, p } of of("WAFv2::IPSet")) add("IPSets", { ARN: id, Name: str(p.Name) ?? id.slice(prefix.length), Addresses: p.Addresses });
  const resolve = (s: any): any => {
    if (Array.isArray(s)) return s.map(resolve);
    if (!s || typeof s !== "object") return s;
    if (s.IPSetReferenceStatement) return { IPSetReferenceStatement: { ARN: ref(s.IPSetReferenceStatement.Arn) } };
    return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, resolve(v)]));
  };
  for (const { id, p } of of("WAFv2::WebACL")) add("WebACLDetails", { Id: id, DefaultAction: p.DefaultAction, Rules: resolve(p.Rules ?? []) });
}

const action = (a: any) => Object.keys(a ?? {})[0];
const field = (f: any) => (f?.SingleHeader ? `ヘッダー ${f.SingleHeader.Name ?? f.SingleHeader.name}` : Object.keys(f ?? {})[0] ?? "");
const decode = (s: string) => { try { return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))); } catch { return s; } };

/** ルールの条件を1行にする */
function condition(s: any, ipsets: Map<string, any>): string {
  const inner = (x: any) => condition(x, ipsets);
  const only = (x: any) => (x.ScopeDownStatement ? `（対象: ${inner(x.ScopeDownStatement)}）` : "");
  const [type, v] = Object.entries<any>(s ?? {})[0] ?? ["", {}];
  if (type === "ManagedRuleGroupStatement") {
    const excluded = (v.ExcludedRules ?? []).map((r: any) => r.Name);
    const changed = (v.RuleActionOverrides ?? []).map((r: any) => `${r.Name}→${action(r.ActionToUse)}`);
    return `マネージドルール ${v.VendorName} / ${v.Name}${excluded.length ? `（除外: ${excluded.join(", ")}）` : ""}${changed.length ? `（変更: ${changed.join(", ")}）` : ""}${only(v)}`;
  }
  if (type === "RateBasedStatement") return `レート制限 ${v.Limit} 回 / ${v.EvaluationWindowSec ?? 300} 秒（${v.AggregateKeyType ?? "IP"} ごと）${only(v)}`;
  if (type === "IPSetReferenceStatement") {
    const set = ipsets.get(v.ARN);
    return `IPセット ${set ? `${set.Name}: ${Array.isArray(set.Addresses) ? set.Addresses.join(", ") : "アドレス不明"}` : String(v.ARN).split("/").slice(-2)[0]}`;
  }
  if (type === "GeoMatchStatement") return `国 ${(v.CountryCodes ?? []).join(", ")}`;
  if (type === "ByteMatchStatement") return `${field(v.FieldToMatch)} が ${v.PositionalConstraint} "${v.SearchString ?? decode(v.SearchStringBase64 ?? "")}"`;
  if (type === "AndStatement") return v.Statements.map(inner).join(" かつ ");
  if (type === "OrStatement") return `(${v.Statements.map(inner).join(" または ")})`;
  if (type === "NotStatement") return `次以外: ${inner(v.Statement)}`;
  return type.replace(/Statement$/, "") || "不明";
}

const ports = (r: any) => {
  const proto = String(r.IpProtocol);
  if (proto === "-1") return "すべての通信";
  const range = r.FromPort === undefined || r.FromPort === -1 ? "全ポート" : r.FromPort === r.ToPort ? String(r.FromPort) : `${r.FromPort}-${r.ToPort}`;
  return `${proto.toUpperCase()} ${range}`;
};
// CDK が「外向きをすべて禁止」するために入れるダミーのルールは数えない
const real = (r: any) => !r.IpRanges?.some((x: any) => x.CidrIp === "255.255.255.255/32");

/** 資源の ID ごとの表示内容 */
export function makeInfo(list: (key: string) => any[], res: { id: string; type: string }[]): Map<string, Info> {
  const out = new Map<string, Info>();
  const groups = new Map<string, any>(list("SecurityGroups").map((g) => [g.GroupId, { ...g, IpPermissions: [...(g.IpPermissions ?? [])], IpPermissionsEgress: [...(g.IpPermissionsEgress ?? [])] }]));
  for (const { group, side, rule } of list("SgRules")) groups.get(group)?.[side].push(rule);
  // テンプレートで外向きを指定していないグループは、AWS がすべて許可する
  for (const g of groups.values()) if (g.fromTemplate && !g.IpPermissionsEgress.length) g.IpPermissionsEgress = [{ IpProtocol: "-1", IpRanges: [{ CidrIp: "0.0.0.0/0" }] }];

  const use = new Map<string, string[]>(list("SgUse"));
  // AWS CLI の出力
  const cli = (id: string, ids: (string | undefined)[] | undefined) => { const found = ids?.filter((x): x is string => !!x); if (found?.length) use.set(id, found); };
  for (const i of list("Reservations").flatMap((r) => r.Instances ?? [])) cli(i.InstanceId, i.SecurityGroups?.map((g: any) => g.GroupId));
  for (const l of list("LoadBalancers")) if (!l.Id) cli(l.LoadBalancerName, l.SecurityGroups);
  for (const db of list("DBInstances")) if (!db.Id) cli(db.DBInstanceIdentifier, db.VpcSecurityGroups?.map((g: any) => g.VpcSecurityGroupId));
  for (const f of list("Functions")) cli(f.FunctionName, f.VpcConfig?.SecurityGroupIds);
  for (const e of list("VpcEndpoints")) cli(e.VpcEndpointId, e.Groups?.map((g: any) => g.GroupId));

  const name = (id: string) => groups.get(id)?.GroupName ?? id.split("/").pop()!;
  const peers = (r: any): string[] => [
    ...(r.IpRanges ?? []).map((x: any) => x.CidrIp), ...(r.Ipv6Ranges ?? []).map((x: any) => x.CidrIpv6),
    ...(r.UserIdGroupPairs ?? []).map((x: any) => `SG ${name(x.GroupId)}`), ...(r.PrefixListIds ?? []).map((x: any) => `プレフィックスリスト ${x.PrefixListId}`),
  ];
  const rows = (rules: any[], arrow: string) => {
    const found = rules.filter(real).flatMap((r) => peers(r).map((p) => `${ports(r)} ${arrow} ${p}`));
    return found.length ? found : ["なし"];
  };
  for (const { id, type } of res) {
    const ids = use.get(id);
    if (!ids) continue;
    const summary: string[] = [], sections: Info["sections"] = [];
    for (const g of ids) {
      const found = groups.get(g);
      if (!found) { sections.push({ title: `SG ${name(g)}`, rows: ["ルールは読み込まれていません"] }); continue; }
      sections.push({ title: `SG ${found.GroupName}: インバウンド`, rows: rows(found.IpPermissions, "←") });
      sections.push({ title: `SG ${found.GroupName}: アウトバウンド`, rows: rows(found.IpPermissionsEgress, "→") });
    }
    if (type === "lb") {
      const inbound = [...new Set(ids.flatMap((g) => rows(groups.get(g)?.IpPermissions ?? [], "←")).filter((x) => x !== "なし"))];
      if (inbound.length) summary.push(`受け付ける範囲: ${inbound.join(" / ")}`);
    }
    out.set(id, { summary, sections });
  }

  const ipsets = new Map<string, any>(list("IPSets").map((s) => [s.ARN, s]));
  for (const acl of list("WebACLDetails")) {
    const rules = [...(acl.Rules ?? [])].sort((a, b) => a.Priority - b.Priority);
    out.set(acl.Id, {
      summary: [`どのルールにも当たらないとき: ${action(acl.DefaultAction) ?? "不明"}`],
      sections: [{
        title: `ルール（${rules.length}件、上から順に評価）`,
        rows: rules.length ? rules.map((r) => {
          // ルールグループは、中のルールの動作をそのまま使う（Count は数えるだけ）
          const act = action(r.Action) ?? (action(r.OverrideAction) === "Count" ? "Count（数えるだけ）" : "グループの動作");
          return `${r.Priority}. ${r.Name} [${act}] ${condition(r.Statement, ipsets)}`;
        }) : ["なし"],
      }],
    });
  }
  return out;
}
