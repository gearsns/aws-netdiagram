/* eslint-disable @typescript-eslint/no-explicit-any */
export type Data = Record<string, any[]>;
export type Subnet = { id: string; vpc: string; name: string; cidr: string; az: string; pub?: boolean };
export type Res = { id: string; type: Type; name: string; vpc?: string; subnet?: string };
export type Edge = [string, string];
/** 画面で追加した資源。place は "vpc:ID" か "subnet:ID"（空は VPC の外）、from と to は接続する相手の名前 */
export type Added = { id: string; type: Type | "vpc" | "public" | "private"; name: string; place: string; az?: string };
/** 画面で編集した線。キーは「元ID\n先ID」、true は追加、false は削除 */
export type Links = Record<string, boolean>;
/** 図に置くコメント */
export type Note = { id: string; text: string; x: number; y: number; color?: string };
export type Model = { vpcs: { id: string; name: string; cidr: string }[]; subnets: Subnet[]; res: Res[]; edges: Edge[]; info: Map<string, Info>; skipped?: string[] };
import type { Type } from "../icons";
import { read } from "./read";
import { fromDac } from "./dac";
import { cfnDetails, makeInfo, type Info } from "./detail";

const tag = (o: any) => (Array.isArray(o.Tags) ? o.Tags.find((t: any) => t.Key === "Name")?.Value : undefined);

/** CloudFormation テンプレートを AWS CLI の出力と同じ形に変換 */
type Stack = { strip: string; name: string; keys: string[] };
function fromCfn(t: any, prefix: string, exports: Map<string, string>, stacks: Stack[], lists: Map<string, string[]>): Data {
  const d: Data = {};
  const add = (k: string, v: any) => (d[k] ??= []).push(v);
  const all = Object.entries<any>(t.Resources);
  /** 文字列、既定値のあるパラメータ、変数のない Sub だけを読む */
  const str = (v: any): string | undefined => {
    const s = t.Parameters?.[v?.Ref] ? t.Parameters[v.Ref].Default : (v?.["Fn::Sub"] ?? v);
    return typeof s === "string" && s && !s.includes("${") ? s : undefined;
  };
  const ref = (v: any): string | undefined => {
    if (typeof v === "string") return v;
    if (v?.["Fn::ImportValue"]) return exports.get(v["Fn::ImportValue"]);
    // リージョン間参照（CrossRegionExportReader）: 属性名に「スタック名＋FnGetAtt＋論理ID」が埋まっている
    const attr = v?.["Fn::GetAtt"]?.[1];
    if (typeof attr === "string" && attr.startsWith("/cdk/exports/")) {
      const tail = attr.split("/").pop()!;
      const rest = tail.match(/FnGetAtt(.+)$/)?.[1] ?? "";
      for (const s of stacks)
        if (tail.startsWith(s.strip)) {
          const hit = s.keys.filter((k) => rest.startsWith(k)).sort((a, b) => b.length - a.length)[0];
          if (hit) return s.name + "/" + hit;
        }
    }
    if (t.Parameters?.[v?.Ref]) return str(v);
    const id = v?.Ref ?? (Array.isArray(v?.["Fn::GetAtt"]) ? v["Fn::GetAtt"][0] : undefined);
    return id ? prefix + id : undefined;
  };
  const az = (v: any) => typeof v === "string" ? v : v?.["Fn::Select"] ? `AZ-${Number(v["Fn::Select"][0]) + 1}` : "AZ不明";
  const of = (type: string) => all.filter(([, r]) => r.Type === "AWS::" + type)
    .map(([k, r]) => ({ id: prefix + k, p: r.Properties ?? {} }));
  // CDK の構成パス（Stack/MyFunction/Resource）から読める名前を作る
  const pretty = (id: string) => {
    const key = id.slice(prefix.length);
    const path: string | undefined = t.Resources[key]?.Metadata?.["aws:cdk:path"];
    return path?.split("/").slice(1).filter((x) => x !== "Resource" && x !== "Default").join("/") || key.replace(/[0-9A-F]{8}$/, "");
  };
  const tags = (id: string, p: any) => [{ Key: "Name", Value: str(tag(p)) ?? pretty(id) }];
  const vpcOfSubnet = new Map<string, string>();

  for (const { id, p } of of("EC2::VPC"))
    add("Vpcs", { VpcId: id, CidrBlock: ref(p.CidrBlock) ?? "", Tags: tags(id, p) });
  for (const { id, p } of of("EC2::Subnet")) {
    vpcOfSubnet.set(id, ref(p.VpcId)!);
    add("Subnets", { SubnetId: id, VpcId: ref(p.VpcId), CidrBlock: ref(p.CidrBlock) ?? "", AvailabilityZone: az(p.AvailabilityZone), Tags: tags(id, p) });
  }
  for (const { p } of of("EC2::VPCGatewayAttachment"))
    if (p.InternetGatewayId) {
      const id = ref(p.InternetGatewayId)!;
      add("InternetGateways", { InternetGatewayId: id, Attachments: [{ VpcId: ref(p.VpcId) }], Tags: tags(id, t.Resources[id.slice(prefix.length)]?.Properties ?? {}) });
    }
  for (const { id, p } of of("EC2::NatGateway"))
    add("NatGateways", { NatGatewayId: id, SubnetId: ref(p.SubnetId), VpcId: vpcOfSubnet.get(ref(p.SubnetId)!), Tags: tags(id, p) });
  const routes = of("EC2::Route");
  const assoc = of("EC2::SubnetRouteTableAssociation");
  for (const { id, p } of of("EC2::RouteTable"))
    add("RouteTables", {
      VpcId: ref(p.VpcId),
      Associations: assoc.filter((a) => ref(a.p.RouteTableId) === id).map((a) => ({ SubnetId: ref(a.p.SubnetId) })),
      // GatewayId を持つルートは IGW 向きとみなす
      Routes: routes.filter((r) => ref(r.p.RouteTableId) === id && r.p.GatewayId).map(() => ({ GatewayId: "igw-" })),
    });
  for (const { id, p } of of("EC2::Instance"))
{
    const given = p.SubnetId ?? p.NetworkInterfaces?.[0]?.SubnetId;
    const subnet = ref(given) ?? (given ? "参照先サブネット" : undefined);
    add("Reservations", { Instances: [{ InstanceId: id, SubnetId: subnet, VpcId: vpcOfSubnet.get(subnet!) ?? (subnet && "参照先VPC"), Tags: tags(id, p) }] });
  }
  for (const { id, p } of of("EC2::VPCEndpoint"))
    add("VpcEndpoints", { VpcEndpointId: id, VpcId: ref(p.VpcId), SubnetIds: p.SubnetIds?.map(ref), ServiceName: JSON.stringify(p.ServiceName).match(/(s3|dynamodb|ssm\w*|ecr\.\w+|logs|secretsmanager)/)?.[0] ?? id.slice(prefix.length) });
  for (const { id, p } of of("ElasticLoadBalancingV2::LoadBalancer")) {
    // サブネットがパラメータのリストなど、値が分からないときは仮の場所に置く
    const given = p.Subnets ?? p.SubnetMappings?.map((m: any) => m.SubnetId);
    const subs: string[] = Array.isArray(given) ? given.map((s: any) => ref(s) ?? "参照先サブネット") : ["参照先サブネット"];
    // Scheme が分からないときは、利用者をつながないように internal とみなす
    const scheme = p.Scheme && (str(p.Scheme) ?? "internal");
    add("LoadBalancers", { Id: id, Scheme: scheme, LoadBalancerName: str(p.Name) ?? id.slice(prefix.length), VpcId: vpcOfSubnet.get(subs[0]) ?? "参照先VPC", AvailabilityZones: subs.map((s: string) => ({ SubnetId: s })) });
  }
  const groups = new Map(of("RDS::DBSubnetGroup").map((g) => [g.id, (g.p.SubnetIds ?? []).map(ref)]));
  // Aurora のインスタンスは、サブネットグループをクラスター側が持つ
  const clusters = new Map(of("RDS::DBCluster").map((c) => [c.id, c.p.DBSubnetGroupName]));
  for (const { id, p } of of("RDS::DBInstance")) {
    const group = p.DBSubnetGroupName ?? clusters.get(ref(p.DBClusterIdentifier)!);
    const subs: string[] = groups.get(ref(group)!) ?? [];
    add("DBInstances", { Id: id, DBInstanceIdentifier: id.slice(prefix.length), DBSubnetGroup: { VpcId: vpcOfSubnet.get(subs[0]), Subnets: subs.map((s) => ({ SubnetIdentifier: s })) } });
  }
  // サーバーレス系リソース
  const svc = (type: Type, cfn: string, nameKey: string) => {
    for (const { id, p } of of(cfn)) add("Services", { id, type, name: str(p[nameKey]) ?? tags(id, p)[0].Value });
  };
  svc("waf", "WAFv2::WebACL", "Name");
  svc("apigw", "ApiGateway::RestApi", "Name");
  for (const { id, p } of of("ApiGateway::RestApi")) if (p.EndpointConfiguration?.Types?.includes("PRIVATE")) add("PrivateApis", id);
  svc("apigw", "ApiGatewayV2::Api", "Name");
  svc("cloudfront", "CloudFront::Distribution", "");
  svc("dynamodb", "DynamoDB::Table", "TableName");
  svc("dynamodb", "DynamoDB::GlobalTable", "TableName");
  svc("s3", "S3::Bucket", "BucketName");
  svc("sqs", "SQS::Queue", "QueueName");
  svc("sns", "SNS::Topic", "TopicName");
  svc("stepfunctions", "StepFunctions::StateMachine", "StateMachineName");
  svc("batch", "Batch::JobQueue", "JobQueueName");
  svc("cognito", "Cognito::UserPool", "UserPoolName");
  svc("eventbridge", "Events::Rule", "Name");
  svc("secrets", "SecretsManager::Secret", "Name");
  svc("amplify", "Amplify::App", "Name");
  svc("ses", "SES::EmailIdentity", "EmailIdentity");
  svc("ses", "SES::ConfigurationSet", "Name");
  svc("firehose", "KinesisFirehose::DeliveryStream", "DeliveryStreamName");
  // Batch の計算環境は、配置先サブネットの中に描く（Split(ImportValue) は、他スタックの出力のリストとして読む）
  const subnetList = (v: any): string[] => {
    const name = v?.["Fn::Split"]?.[1]?.["Fn::ImportValue"];
    if (name) return lists.get(name) ?? [];
    return Array.isArray(v) ? v.map(ref).filter((x): x is string => !!x) : [];
  };
  for (const { id, p } of of("Batch::ComputeEnvironment"))
    add("Batches", { id, name: pretty(id), subnets: subnetList(p.ComputeResources?.Subnets) });
  // Auto Scaling: 配置先サブネットごとに描く。名前や構成パスに fck-nat があるものだけ fck-nat と表示する
  const place = (id: string, type: Type, name: string, subs: string[]) => {
    if (!subs.length) add("Services", { id, type, name });
    for (const s of subs) add("Services", { id, type, name, vpc: vpcOfSubnet.get(s) ?? "参照先VPC", subnet: s });
  };
  for (const { id, p } of of("AutoScaling::AutoScalingGroup")) {
    const hint = t.Resources[id.slice(prefix.length)].Metadata?.["aws:cdk:path"] ?? id.slice(prefix.length);
    place(id, /fck-?nat/i.test(hint) ? "fcknat" : "asg", pretty(id), subnetList(p.VPCZoneIdentifier));
  }
  // ECS サービス（サブネット指定がないものは VPC の外に描く）
  for (const { id, p } of of("ECS::Service"))
    place(id, "ecs", typeof p.ServiceName === "string" ? p.ServiceName : pretty(id), subnetList(p.NetworkConfiguration?.AwsvpcConfiguration?.Subnets));
  // ElastiCache: サーバーレスは各サブネット、それ以外はサブネットグループの先頭に描く
  const cacheGroups = new Map(of("ElastiCache::SubnetGroup").map((g) => [g.id, subnetList(g.p.SubnetIds)]));
  for (const { id, p } of of("ElastiCache::ServerlessCache"))
    place(id, "elasticache", typeof p.ServerlessCacheName === "string" ? p.ServerlessCacheName : pretty(id), subnetList(p.SubnetIds));
  for (const type of ["ElastiCache::ReplicationGroup", "ElastiCache::CacheCluster"])
    for (const { id, p } of of(type)) {
      if (p.ReplicationGroupId) continue; // レプリケーショングループ側で描く
      place(id, "elasticache", pretty(id), (cacheGroups.get(ref(p.CacheSubnetGroupName)!) ?? []).slice(0, 1));
    }
  // VPCがテンプレートに無くても（既存VPCの参照）、VPC内として扱う
  const vpcConfig = (ids: (string | undefined)[]) => {
    const first = ids[0] ?? "参照先サブネット";
    return { SubnetIds: [first], VpcId: vpcOfSubnet.get(first) ?? "参照先VPC" };
  };
  // CDK が自動で作る補助 Lambda（デプロイ時だけ動く）は図に出さない
  const helper = /LogRetention|CustomResourceProvider|Provider\/framework-|CrossRegion|BucketNotificationsHandler|EnsureCodeCommitRepoFunction/;
  for (const { id, p } of of("Lambda::Function").filter((f) => !helper.test(t.Resources[f.id.slice(prefix.length)]?.Metadata?.["aws:cdk:path"] ?? f.id)))
    add("Functions", { FunctionName: id, DisplayName: typeof p.FunctionName === "string" ? p.FunctionName : pretty(id), VpcConfig: p.VpcConfig && vpcConfig(Array.isArray(p.VpcConfig.SubnetIds) ? p.VpcConfig.SubnetIds.map(ref) : []) });

  // プロパティ内の Ref / GetAtt / Sub をたどって接続を作る
  const refs = (v: any): string[] => {
    if (!v || typeof v !== "object") return [];
    if (v.Ref || v["Fn::GetAtt"] || v["Fn::ImportValue"]) return [ref(v)!];
    if (v["Fn::Sub"]) return [...JSON.stringify(v["Fn::Sub"]).matchAll(/\$\{(\w+)[.}]/g)].map((m) => prefix + m[1]).concat(refs(v["Fn::Sub"]));
    return Object.values(v).flatMap(refs);
  };
  const link = (from: any, to: any) => { for (const a of refs(from)) for (const b of refs(to)) add("Edges", [a, b]); };
  for (const { p } of of("WAFv2::WebACLAssociation")) link(p.WebACLArn, p.ResourceArn);
  for (const { id, p } of of("CloudFront::Distribution")) {
    const self = { Ref: id.slice(prefix.length) };
    link(p.DistributionConfig?.WebACLId, self);
    link(self, p.DistributionConfig?.Origins);
  }
  // ロードバランサー: リスナー（とルール）→ ターゲットグループ → ターゲット。スタックをまたぐので、結合は parse() で行う
  const pair = (key: string, from: any, to: any) => { for (const a of refs(from)) for (const b of refs(to)) add(key, [a, b]); };
  for (const { id, p } of of("ElasticLoadBalancingV2::Listener")) {
    pair("ListenerLb", { Ref: id.slice(prefix.length) }, p.LoadBalancerArn);
    pair("ListenerTg", { Ref: id.slice(prefix.length) }, p.DefaultActions);
  }
  for (const { p } of of("ElasticLoadBalancingV2::ListenerRule")) pair("ListenerTg", p.ListenerArn, p.Actions);
  for (const { id, p } of of("ElasticLoadBalancingV2::TargetGroup")) {
    const self = { Ref: id.slice(prefix.length) };
    pair("TgTarget", self, p.Targets);
    // ターゲットがパラメータで値が分からないときは、パラメータ名の EC2 を仮に描く（既定値が空なら未指定）
    for (const item of Array.isArray(p.Targets) ? p.Targets : []) {
      const key = (item?.["Fn::If"]?.[1] ?? item)?.Id?.Ref;
      const param = t.Parameters?.[key];
      if (!param || param.Default === "" || str(p.TargetType) === "ip") continue;
      add("Services", { id: prefix + key, type: "ec2", name: key, vpc: "参照先VPC", subnet: "参照先サブネット" });
      add("TgTarget", [ref(self), prefix + key]);
    }
  }
  for (const { id, p } of of("AutoScaling::AutoScalingGroup")) pair("TgTarget", p.TargetGroupARNs, { Ref: id.slice(prefix.length) });
  for (const { id, p } of of("ECS::Service")) pair("TgTarget", p.LoadBalancers, { Ref: id.slice(prefix.length) });
  for (const { p } of of("ApiGateway::Method")) link(p.RestApiId, p.Integration?.Uri);
  for (const { p } of of("ApiGatewayV2::Integration")) link(p.ApiId, p.IntegrationUri);
  for (const { p } of of("Lambda::EventSourceMapping")) link(p.EventSourceArn, p.FunctionName);
  // S3イベント通知（素のCloudFormationと、CDKが作るカスタムリソース）
  for (const { id, p } of of("S3::Bucket")) link({ Ref: id.slice(prefix.length) }, p.NotificationConfiguration);
  for (const { p } of all.filter(([, r]) => r.Type === "Custom::S3BucketNotifications").map(([, r]) => ({ p: r.Properties })))
    link(p.BucketName, p.NotificationConfiguration);
  for (const { p } of of("SNS::Subscription")) link(p.TopicArn, p.Endpoint);
  for (const { id, p } of of("Lambda::Function"))
    for (const a of refs({ Ref: id.slice(prefix.length) })) for (const b of refs(p.Environment)) add("EnvEdges", [a, b]);
  for (const { id, p } of of("StepFunctions::StateMachine")) link({ Ref: id.slice(prefix.length) }, p.DefinitionString);
  for (const { id, p } of of("Events::Rule")) link({ Ref: id.slice(prefix.length) }, p.Targets);
  for (const { id, p } of of("Batch::JobQueue")) link({ Ref: id.slice(prefix.length) }, p.ComputeEnvironmentOrder);
  for (const { id, p } of of("Cognito::UserPool")) link({ Ref: id.slice(prefix.length) }, p.LambdaConfig);
  for (const { id, p } of of("Amplify::App")) link({ Ref: id.slice(prefix.length) }, p.EnvironmentVariables);
  for (const { id, p } of of("SES::EmailIdentity")) link({ Ref: id.slice(prefix.length) }, p.ConfigurationSetAttributes);
  for (const { p } of of("SES::ConfigurationSetEventDestination")) link(p.ConfigurationSetName, p.EventDestination?.KinesisFirehoseDestination?.DeliveryStreamARN);
  for (const { id, p } of of("KinesisFirehose::DeliveryStream"))
    link({ Ref: id.slice(prefix.length) }, [p.S3DestinationConfiguration?.BucketARN, p.ExtendedS3DestinationConfiguration?.BucketARN]);
  cfnDetails({ of, ref, str, add, prefix });
  return d;
}

export function parse(files: { name: string; text: string }[], showUser = true, added: Added[] = [], links: Links = {}, names: Record<string, string> = {}): Model {
  const d: Data = {};
  // 先に全テンプレートの Export を集め、スタック間参照を解決する
  const exports = new Map<string, string>();
  const stacks: Stack[] = [];
  // 「ID,ID,ID」のように連結して出力された値は、IDのリストとして覚える
  const lists = new Map<string, string[]>();
  for (const f of files) {
    try {
      const j = read(f.text);
      if (j.Resources) stacks.push({ strip: f.name.replace(/(\.template)?\.json$/, "").replace(/-/g, ""), name: f.name, keys: Object.keys(j.Resources) });
      for (const o of Object.values<any>(j.Outputs ?? {})) {
        const id = o.Value?.Ref ?? o.Value?.["Fn::GetAtt"]?.[0];
        if (id && typeof o.Export?.Name === "string") exports.set(o.Export.Name, f.name + "/" + id);
        const parts = o.Value?.["Fn::Join"]?.[1];
        if (typeof o.Export?.Name === "string" && Array.isArray(parts))
          lists.set(o.Export.Name, parts.map((x: any) => x?.Ref).filter(Boolean).map((r: string) => f.name + "/" + r));
      }
    } catch { /* 読めないファイルは下でエラーにする */ }
  }
  for (const f of files) {
    let json: any;
    try { json = read(f.text); } catch { throw new Error(`${f.name} はJSONやYAMLとして読めません。`); }
    // get-web-acl の出力は1件だけなので、一覧の形にそろえる
    const part: Data = json.Diagram?.Resources ? fromDac(json.Diagram, f.name + "/") : json.Resources ? fromCfn(json, f.name + "/", exports, stacks, lists) : json.WebACL ? { WebACLDetails: [json.WebACL] } : json;
    for (const [k, v] of Object.entries(part)) if (Array.isArray(v)) (d[k] ??= []).push(...v);
  }
  const list = (k: string) => d[k] ?? [];
  const vpcs = list("Vpcs").map((v) => ({ id: v.VpcId, name: tag(v) ?? v.VpcId, cidr: v.CidrBlock }));
  const tables = list("RouteTables");
  const subnets: Subnet[] = list("Subnets").map((s) => {
    const rt = tables.find((t) => t.Associations?.some((a: any) => a.SubnetId === s.SubnetId))
      ?? tables.find((t) => t.VpcId === s.VpcId && t.Associations?.some((a: any) => a.Main));
    return {
      id: s.SubnetId, vpc: s.VpcId, name: tag(s) ?? s.SubnetId, cidr: s.CidrBlock, az: s.AvailabilityZone,
      // ルートテーブルが無い場合は public/private を判定しない
      pub: "Pub" in s ? s.Pub : tables.length ? !!rt?.Routes?.some((r: any) => r.GatewayId?.startsWith("igw-")) : undefined,
    };
  });
  const res: Res[] = [];
  const add = (id: string, type: Type, name: string, vpc?: string, subnet?: string) => res.push({ id, type, name, vpc, subnet });
  for (const g of list("InternetGateways")) add(g.InternetGatewayId, "igw", tag(g) ?? g.InternetGatewayId, g.Attachments?.[0]?.VpcId);
  for (const n of list("NatGateways")) if (n.State !== "deleted") add(n.NatGatewayId, "nat", tag(n) ?? n.NatGatewayId, n.VpcId, n.SubnetId);
  for (const i of list("Reservations").flatMap((r) => r.Instances ?? []))
    if (i.State?.Name !== "terminated") add(i.InstanceId, "ec2", tag(i) ?? i.InstanceId, i.VpcId, i.SubnetId);
  for (const e of list("VpcEndpoints")) {
    const name = String(e.ServiceName).replace(/^com\.amazonaws\.[^.]+\./, "");
    for (const s of e.SubnetIds?.length ? e.SubnetIds : [undefined]) add(e.VpcEndpointId, "endpoint", name, e.VpcId, s);
  }
  for (const l of list("LoadBalancers"))
    for (const z of l.AvailabilityZones ?? []) add(l.Id ?? l.LoadBalancerName, "lb", l.LoadBalancerName, l.VpcId, z.SubnetId);
  for (const db of list("DBInstances")) {
    const g = db.DBSubnetGroup;
    const s = g?.Subnets?.find((x: any) => x.SubnetAvailabilityZone?.Name === db.AvailabilityZone) ?? g?.Subnets?.[0];
    add(db.Id ?? db.DBInstanceIdentifier, "rds", db.DBInstanceIdentifier, g?.VpcId, s?.SubnetIdentifier);
  }
  // Lambda (list-functions), API Gateway (get-rest-apis / get-apis), WAF (list-web-acls)
  for (const f of list("Functions"))
    add(f.FunctionName, "lambda", f.DisplayName ?? f.FunctionName, f.VpcConfig?.VpcId || undefined, f.VpcConfig?.SubnetIds?.[0]);
  for (const a of list("items")) add(a.id, "apigw", a.name);
  for (const a of list("Items")) if (a.ApiId) add(a.ApiId, "apigw", a.Name);
  for (const w of list("WebACLs")) add(w.Id, "waf", w.Name);
  // get-web-acl だけを読み込んだときも描く（テンプレート由来は Services にある）
  for (const w of list("WebACLDetails")) if (w.Name && !res.some((r) => r.id === w.Id)) add(w.Id, "waf", w.Name);
  for (const s of list("Services")) add(s.id, s.type, s.name, s.vpc, s.subnet);
  // Batch の計算環境: 配置先のサブネットごとに、VPC の中に描く
  for (const b of list("Batches")) {
    const subs: string[] = b.subnets ?? [];
    if (!subs.length) add(b.id, "batch", b.name);
    for (const s of subs) add(b.id, "batch", b.name, subnets.find((x) => x.id === s)?.vpc, s);
  }

  for (const a of added) if (a.type === "vpc") vpcs.push({ id: a.id, name: a.name, cidr: "" });
  for (const a of added)
    if (a.type === "public" || a.type === "private") subnets.push({ id: a.id, vpc: a.place.slice(4), name: a.name, cidr: "", az: a.az ?? "AZ-1", pub: a.type === "public" });
  for (const a of added) {
    if (a.type === "vpc" || a.type === "public" || a.type === "private") continue;
    const [kind, ...rest] = a.place.split(":"), id = rest.join(":");
    add(a.id, a.type, a.name, kind === "vpc" ? id : subnets.find((s) => s.id === id)?.vpc, kind === "subnet" ? id : undefined);
  }
  const edges: Edge[] = list("Edges") as Edge[];
  const pairs = (k: string) => list(k) as Edge[];
  for (const [listener, tg] of pairs("ListenerTg"))
    for (const [l, lb] of pairs("ListenerLb")) if (l === listener)
      for (const [g, target] of pairs("TgTarget")) if (g === tg) edges.push([lb, target]);
  // 環境変数由来の線は、データや処理の呼び出し先だけ残す（Cognito・Secrets などの設定値は出さない）
  const keep = new Set<string>(["dynamodb", "s3", "sqs", "stepfunctions", "lambda"]);
  for (const [a, b] of list("EnvEdges") as Edge[]) if (keep.has(res.find((r) => r.id === b)?.type as string)) edges.push([a, b]);
  // 画面で追加した線と、削除した線
  const extra = Object.keys(links).filter((k) => links[k]).map((k) => k.split("\n") as Edge);
  const exists = (id: string) => res.some((r) => r.id === id);
  for (const [a, b] of extra) if (exists(a) && exists(b)) edges.push([a, b]);
  const drop = () => { for (let i = edges.length - 1; i >= 0; i--) if (links[edges[i].join("\n")] === false) edges.splice(i, 1); };
  drop();
  // サブネットが別のテンプレート（スタック）にある場合、VPC は全ファイルを読んだここで補う
  for (const r of res) r.vpc = subnets.find((s) => s.id === r.subnet)?.vpc ?? r.vpc;
  // ユーザー: 外から直接アクセスを受ける入口につなぐ（WAF があれば WAF につなぐ）
  if (showUser) {
    const internal = new Set<string>([
      ...list("PrivateApis"),
      ...list("items").filter((a) => a.endpointConfiguration?.types?.includes("PRIVATE")).map((a) => a.id),
      ...list("LoadBalancers").filter((l) => l.Scheme === "internal").map((l) => l.Id ?? l.LoadBalancerName),
    ]);
    const typeOf = new Map(res.map((r) => [r.id, r.type]));
    const entries = new Set<string>();
    // 手で追加した資源の線は手で引くので、利用者を自動ではつながない
    const manual = new Set(added.map((a) => a.id));
    for (const r of res) {
      if (!["cloudfront", "amplify", "apigw", "lb"].includes(r.type) || internal.has(r.id) || manual.has(r.id)) continue;
      const callers = edges.filter(([, to]) => to === r.id).map(([from]) => from);
      if (callers.some((c) => typeOf.get(c) !== "waf")) continue;
      for (const id of callers.length ? callers : [r.id]) entries.add(id);
    }
    if (entries.size) add("user", "user", "利用者");
    for (const id of entries) edges.push(["user", id]);
    for (const [a, b] of extra) if (a === "user" && exists(b)) {
      if (!exists("user")) add("user", "user", "利用者");
      edges.push([a, b]);
    }
    drop();
  }
  // 定義を読み込んでいないVPC・サブネットは、仮の枠を作って囲む
  for (const r of res) {
    if (!r.vpc) continue;
    if (!vpcs.some((v) => v.id === r.vpc)) vpcs.push({ id: r.vpc, name: r.vpc === "参照先VPC" ? "（定義なし）" : r.vpc, cidr: "" });
    if (r.subnet && !subnets.some((n) => n.id === r.subnet))
      subnets.push({ id: r.subnet, vpc: r.vpc, name: r.subnet, cidr: "", az: "AZ不明" });
  }
  if (files.length && !vpcs.length && !res.length) throw new Error("描けるリソースが見つかりません。");
  // 画面で変えた名前
  for (const r of res) r.name = names[r.id] ?? r.name;
  return { vpcs, subnets, res, edges, info: makeInfo(list, res), skipped: list("Skipped") };
}
