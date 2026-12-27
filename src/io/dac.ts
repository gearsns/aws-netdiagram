// awsdac (awslabs/diagram-as-code) の YAML の読み込みと書き出し
import * as yaml from "js-yaml";
import type { Type } from "../icons";
import type { Box } from "../diagram/layout";

const DEFINITION = "https://raw.githubusercontent.com/awslabs/diagram-as-code/main/definitions/definition-for-aws-icons-light.yaml";
/** 種類の対応。[Type, Preset] */
const DAC: Record<Type, [string, string?]> = {
  user: ["AWS::Diagram::Resource", "User"], waf: ["AWS::WAFv2::WebACL"], cloudfront: ["AWS::CloudFront"], amplify: ["AWS::Amplify::App"],
  cognito: ["AWS::Cognito::UserPool"], apigw: ["AWS::ApiGateway"], eventbridge: ["AWS::Events::Rule"], stepfunctions: ["AWS::StepFunctions"],
  ses: ["AWS::SES"], firehose: ["AWS::Kinesis"], sns: ["AWS::SNS::Topic"], sqs: ["AWS::SQS::Queue"], lambda: ["AWS::Lambda::Function"],
  ecs: ["AWS::ECS::Service"], batch: ["AWS::Batch"], dynamodb: ["AWS::DynamoDB::Table"], elasticache: ["AWS::ElastiCache::CacheCluster"],
  rds: ["AWS::RDS::DBInstance"], s3: ["AWS::S3::Bucket"], secrets: ["AWS::SecretsManager::Secret"], ec2: ["AWS::EC2::Instance"],
  lb: ["AWS::ElasticLoadBalancingV2::LoadBalancer", "Application Load Balancer"], igw: ["AWS::EC2::InternetGateway"], nat: ["AWS::EC2::NatGateway"],
  endpoint: ["AWS::EC2::VPCEndpoint"], asg: ["AWS::AutoScaling::AutoScalingGroup"], fcknat: ["AWS::EC2::Instance"],
};
/** 読み込むときだけ使う別名 */
const ALIAS: Record<string, Type> = {
  "AWS::ApiGatewayV2::Api": "apigw", "AWS::KinesisFirehose::DeliveryStream": "firehose", "AWS::RDS::DBCluster": "rds", "AWS::ElasticLoadBalancing::LoadBalancer": "lb", "AWS::ECS::Cluster": "ecs",
};
/** "名前 (10.0.0.0/24)" を名前と CIDR に分ける */
const named = (title: string) => { const m = title.match(/^(.*?)\s*\(([\d.]+\/\d+)\)\s*$/s); return m ? { name: m[1], cidr: m[2] } : { name: title, cidr: "" }; };
const typeOf = (r: any): Type | undefined => {
  if (/^user/i.test(r.Preset ?? "")) return "user";
  if (ALIAS[r.Type]) return ALIAS[r.Type];
  if (r.Type === "AWS::Diagram::Resource") return;
  // 同じサービスの別の種類（AWS::Lambda など）も受け付ける
  const all = Object.entries(DAC) as [Type, [string, string?]][];
  return (all.find(([, [t]]) => t === r.Type) ?? all.find(([, [t]]) => t.startsWith(r.Type + "::"))
    ?? all.find(([, [t]]) => t.split("::").length === 2 && r.Type.startsWith(t + "::")))?.[0];
};

/** awsdac の定義を、AWS CLI の出力と同じ形に変換 */
export function fromDac(diagram: any, prefix: string): Record<string, any[]> {
  const all: Record<string, any> = diagram.Resources ?? {};
  const d: Record<string, any[]> = {}, put = (k: string, v: any) => (d[k] ??= []).push(v);
  const leaves = new Set<string>(), seen = new Set<string>();
  const walk = (key: string, at: { vpc?: string; subnet?: string; az?: string }) => {
    const r = all[key];
    if (!r || seen.has(key)) return;
    seen.add(key);
    const id = prefix + key, title = String(r.Title ?? key);
    const inside: string[] = [...(r.Children ?? []), ...(r.BorderChildren ?? []).map((b: any) => b.Resource)];
    if (r.Type === "AWS::EC2::VPC") {
      const { name, cidr } = named(title);
      put("Vpcs", { VpcId: id, CidrBlock: cidr, Tags: [{ Key: "Name", Value: name }] });
      inside.forEach((c) => walk(c, { vpc: id }));
    } else if (r.Type === "AWS::EC2::Subnet") {
      const { name, cidr } = named(title);
      const pub = r.Preset === "PublicSubnet" ? true : r.Preset === "PrivateSubnet" ? false : undefined;
      put("Subnets", { SubnetId: id, VpcId: at.vpc ?? "参照先VPC", CidrBlock: cidr, AvailabilityZone: at.az ?? "AZ-1", Pub: pub, Tags: [{ Key: "Name", Value: name }] });
      inside.forEach((c) => walk(c, { ...at, vpc: at.vpc ?? "参照先VPC", subnet: id }));
    } else if (r.Type === "AWS::EC2::AvailabilityZone") {
      inside.forEach((c) => walk(c, { ...at, az: title }));
    } else if (inside.length) {
      inside.forEach((c) => walk(c, at)); // Canvas、Cloud、Stack などは中身だけ使う
    } else {
      const type = typeOf(r);
      if (type) { leaves.add(key); put("Services", { id, type, name: title, vpc: at.vpc, subnet: at.subnet }); }
      else if (!/::Diagram::(Canvas|Cloud|VerticalStack|HorizontalStack)$/.test(r.Type)) put("Skipped", `${key}（${r.Type}）`);
    }
  };
  Object.keys(all).filter((k) => all[k].Type === "AWS::Diagram::Canvas").forEach((k) => walk(k, {}));
  // Stack につながる線は、中の資源それぞれの線にする（VPC やサブネットの枠につながる線は描けない）
  const ends = (k: string): string[] => (leaves.has(k) ? [k] : /Stack$/.test(all[k]?.Type) ? (all[k].Children ?? []).flatMap(ends) : []);
  for (const l of diagram.Links ?? []) {
    const from = ends(l.Source), to = ends(l.Target);
    if (!from.length || !to.length) { put("Skipped", `線 ${l.Source} → ${l.Target}`); continue; }
    const back = l.SourceArrowHead && !l.TargetArrowHead;
    for (const a of from) for (const b of to) put("Edges", [prefix + (back ? b : a), prefix + (back ? a : b)]);
  }
  return d;
}

type R = { x: number; y: number; w: number; h: number };
/** 図を awsdac の YAML にする。links は資源どうしの接続 */
export function toDac({ boxes, links }: { boxes: Box[]; links: [string, string][] }): string {
  const res: Record<string, any> = {}, keys = new Map<string, string[]>(), at = new Map<string, R>(), abs = new Map<string, R>();
  const groups: { ids: string[]; key: string }[] = [];
  const unique = (s: string) => { let k = s, n = 2; while (k in res) k = `${s}-${n++}`; return k; };
  const add = (base: string, body: any) => { const k = unique(base); res[k] = body; return k; };
  const stack = (dir: "Horizontal" | "Vertical", children: string[]) => (children.length === 1 ? children[0] : add(`${dir}Stack`, { Type: `AWS::Diagram::${dir}Stack`, Children: children }));
  for (const b of boxes) {
    const p = abs.get(b.parent ?? "") ?? { x: 0, y: 0 };
    abs.set(b.id, { x: p.x + b.x, y: p.y + b.y, w: b.w, h: b.h });
  }
  // 重ならない切れ目で上下・左右に分けて、今の並びを Stack の入れ子にする
  const split = (list: Box[], axis: "x" | "y") => {
    const size = axis === "x" ? "w" : "h", groups: Box[][] = [];
    let end = -Infinity;
    for (const b of [...list].sort((p, q) => p[axis] - q[axis])) {
      if (b[axis] >= end) groups.push([]);
      groups[groups.length - 1].push(b);
      end = Math.max(end, b[axis] + b[size]);
    }
    return groups;
  };
  const arrange = (list: Box[]): string => {
    if (list.length === 1) return emit(list[0]);
    const rows = split(list, "y");
    if (rows.length > 1) return stack("Vertical", rows.map(arrange));
    const cols = split(list, "x");
    if (cols.length > 1) return stack("Horizontal", cols.map(arrange));
    return stack("Vertical", [...list].sort((p, q) => p.y - q.y).map(emit));
  };
  const emit = (b: Box): string => {
    const inner = boxes.filter((o) => o.parent === b.id);
    if (b.kind === "res") {
      const members = b.members!.map((m) => {
        const [Type, Preset] = DAC[b.icon!];
        const k = add(m.name, { Type, ...(Preset ? { Preset } : {}), Title: m.name });
        keys.set(m.id, [...(keys.get(m.id) ?? []), k]);
        at.set(k, abs.get(b.id)!);
        return k;
      });
      // まとめた箱は、図と同じ列数で並べる
      const cols = b.cols || (members.length > 24 ? 3 : members.length > 8 ? 2 : 1), rows = Math.ceil(members.length / cols);
      const key = stack("Horizontal", Array.from({ length: Math.ceil(members.length / rows) }, (_, i) => stack("Vertical", members.slice(i * rows, (i + 1) * rows))));
      at.set(key, abs.get(b.id)!);
      groups.push({ ids: b.members!.map((m) => m.id), key });
      return key;
    }
    const Children = inner.length ? [arrange(inner)] : [];
    if (b.kind === "vpc") {
      const [name, cidr] = b.lines;
      return add(name, { Type: "AWS::EC2::VPC", Title: cidr ? `${name} (${cidr})` : name, Children });
    }
    if (b.key.startsWith("col:")) return Children[0];
    if (b.kind === "az") return add(b.lines[0], { Type: "AWS::EC2::AvailabilityZone", Title: b.lines[0], Children });
    const [name, cidr] = b.lines;
    const Preset = b.kind === "public" ? "PublicSubnet" : b.kind === "private" ? "PrivateSubnet" : undefined;
    return add(name, { Type: "AWS::EC2::Subnet", ...(Preset ? { Preset } : {}), Title: cidr ? `${name} (${cidr})` : name, Children });
  };
  const top = boxes.filter((b) => !b.parent);
  const root = top.length ? arrange(top) : undefined;
  const Canvas = { Type: "AWS::Diagram::Canvas", Direction: "vertical", Children: root ? [root] : [] };
  const has = new Set(links.map(([a, b]) => `${a}\n${b}`));
  const boxOf = new Map(groups.flatMap((g) => g.ids.map((id) => [id, g] as const)));
  const pairs = new Map<string, [string, string]>();
  for (const [a, b] of links) {
    const s = boxOf.get(a), t = boxOf.get(b);
    if (!s || !t) continue;
    // 複数のサブネットに描く資源は、描いた数だけ線を出す
    const whole = [...s.ids, ...t.ids].every((x) => keys.get(x)!.length === 1) && s.ids.every((x) => t.ids.every((y) => has.has(`${x}\n${y}`)));
    for (const p of whole ? [[s.key, t.key]] : (keys.get(a) ?? []).flatMap((x) => (keys.get(b) ?? []).map((y) => [x, y])))
      pairs.set(p.join("\n"), p as [string, string]);
  }
  const Links = [...pairs.values()].map(([s, t]) => {
    const p = at.get(s)!, q = at.get(t)!, dx = q.x - p.x, dy = q.y - p.y;
    const [SourcePosition, TargetPosition] = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? ["E", "W"] : ["W", "E"]) : dy >= 0 ? ["S", "N"] : ["N", "S"];
    return { Source: s, SourcePosition, Target: t, TargetPosition, TargetArrowHead: { Type: "Open" }, Type: "orthogonal" };
  });
  return yaml.dump({ Diagram: { DefinitionFiles: [{ Type: "URL", Url: DEFINITION }], Resources: { Canvas, ...res }, Links } }, { noRefs: true, lineWidth: -1 });
}
