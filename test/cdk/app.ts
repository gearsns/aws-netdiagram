// テストパターン用の CDK アプリ。1パターン = 1スタック（スタック間参照だけ2スタック）。デプロイはしない。
import * as cdk from "aws-cdk-lib";
import {
  aws_apigateway as apigw, aws_autoscaling as asg, aws_batch as batch, aws_cloudfront as cf,
  aws_cloudfront_origins as origins, aws_dynamodb as ddb, aws_ec2 as ec2, aws_ecs as ecs,
  aws_elasticloadbalancingv2 as elb, aws_events as events, aws_events_targets as targets,
  aws_lambda as lambda, aws_lambda_event_sources as sources, aws_rds as rds, aws_s3 as s3,
  aws_s3_notifications as s3n, aws_sns as sns, aws_sns_subscriptions as subs, aws_sqs as sqs,
  aws_stepfunctions as sfn, aws_stepfunctions_tasks as tasks, aws_wafv2 as waf,
} from "aws-cdk-lib";

const app = new cdk.App();
const fn = (s: cdk.Stack, id: string, props: Partial<lambda.FunctionProps> = {}) =>
  new lambda.Function(s, id, { runtime: lambda.Runtime.NODEJS_22_X, handler: "index.handler", code: lambda.Code.fromInline("exports.handler=async()=>{}"), ...props });
const acl = (s: cdk.Stack, id: string, scope: "REGIONAL" | "CLOUDFRONT") =>
  new waf.CfnWebACL(s, id, { name: id, scope, defaultAction: { allow: {} }, visibilityConfig: { cloudWatchMetricsEnabled: false, metricName: id, sampledRequestsEnabled: false } });

// P01: 3層VPC
{
  const s = new cdk.Stack(app, "P01");
  const vpc = new ec2.Vpc(s, "Vpc", {
    maxAzs: 2, natGateways: 1,
    subnetConfiguration: [
      { name: "Web", subnetType: ec2.SubnetType.PUBLIC },
      { name: "App", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      { name: "Data", subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
    ],
  });
  new elb.ApplicationLoadBalancer(s, "Alb", { vpc, internetFacing: true });
  new ec2.Instance(s, "Server", { vpc, instanceType: new ec2.InstanceType("t3.micro"), machineImage: ec2.MachineImage.latestAmazonLinux2023(), vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS } });
  new rds.DatabaseInstance(s, "Db", { vpc, engine: rds.DatabaseInstanceEngine.POSTGRES, vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED } });
  vpc.addGatewayEndpoint("S3Ep", { service: ec2.GatewayVpcEndpointAwsService.S3 });
  vpc.addInterfaceEndpoint("SmEp", { service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER, subnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED } });
}

// P02: WAF -> API Gateway -> Lambda -> DynamoDB
{
  const s = new cdk.Stack(app, "P02");
  const table = new ddb.Table(s, "Table", { partitionKey: { name: "id", type: ddb.AttributeType.STRING } });
  const handler = fn(s, "Handler", { environment: { TABLE: table.tableName } });
  const api = new apigw.LambdaRestApi(s, "Api", { handler });
  new waf.CfnWebACLAssociation(s, "Assoc", { webAclArn: acl(s, "ApiAcl", "REGIONAL").attrArn, resourceArn: api.deploymentStage.stageArn });
}

// P03: 非同期・イベント系
{
  const s = new cdk.Stack(app, "P03");
  const bucket = new s3.Bucket(s, "Uploads");
  const topic = new sns.Topic(s, "Topic");
  const queue = new sqs.Queue(s, "Queue");
  const worker = fn(s, "Worker");
  const onUpload = fn(s, "OnUpload");
  bucket.addEventNotification(s3.EventType.OBJECT_CREATED, new s3n.LambdaDestination(onUpload));
  topic.addSubscription(new subs.SqsSubscription(queue));
  worker.addEventSource(new sources.SqsEventSource(queue));
  const flow = new sfn.StateMachine(s, "Flow", { definitionBody: sfn.DefinitionBody.fromChainable(new tasks.LambdaInvoke(s, "Step", { lambdaFunction: worker })) });
  new events.Rule(s, "Cron", { schedule: events.Schedule.rate(cdk.Duration.hours(1)), targets: [new targets.SfnStateMachine(flow)] });
  new cf.Distribution(s, "Cdn", { defaultBehavior: { origin: origins.S3BucketOrigin.withOriginAccessControl(new s3.Bucket(s, "Site")) } });
}

// P04: スタック間参照（VPC と、そこに置く Lambda）
{
  const net = new cdk.Stack(app, "P04Net");
  const vpc = new ec2.Vpc(net, "Vpc", { maxAzs: 2, natGateways: 1 });
  const s = new cdk.Stack(app, "P04App");
  fn(s, "InVpc", { vpc });
}

// P05: リージョン間参照（us-east-1 の WAF -> 東京の CloudFront）
{
  const env = (region: string) => ({ env: { account: "111111111111", region }, crossRegionReferences: true });
  const edge = new cdk.Stack(app, "P05Waf", { ...env("us-east-1") });
  const web = acl(edge, "EdgeAcl", "CLOUDFRONT");
  const s = new cdk.Stack(app, "P05Web", { ...env("ap-northeast-1") });
  new cf.Distribution(s, "Cdn", { webAclId: web.attrArn, defaultBehavior: { origin: new origins.HttpOrigin("example.com") } });
}

// P06: テンプレートに定義のない既存VPCの参照
{
  const s = new cdk.Stack(app, "P06");
  const vpc = ec2.Vpc.fromVpcAttributes(s, "Ext", { vpcId: "vpc-0123", availabilityZones: ["a"], privateSubnetIds: ["subnet-0123"] });
  fn(s, "InExt", { vpc });
}

// P07: Batch と fck-nat 風の ASG
{
  const s = new cdk.Stack(app, "P07");
  const vpc = new ec2.Vpc(s, "Vpc", { maxAzs: 2, natGateways: 0 });
  new asg.AutoScalingGroup(s, "Nat", { vpc, instanceType: new ec2.InstanceType("t4g.nano"), machineImage: ecs.EcsOptimizedImage.amazonLinux2023(), vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC } });
  const env = new batch.FargateComputeEnvironment(s, "Compute", { vpc });
  new batch.JobQueue(s, "Jobs", { computeEnvironments: [{ computeEnvironment: env, order: 1 }] });
}

// P08: スタック間参照で、EC2・ALB・RDS を別スタックの VPC に置く
{
  const net = new cdk.Stack(app, "P08Net");
  const vpc = new ec2.Vpc(net, "Vpc", { maxAzs: 2, natGateways: 1 });
  const s = new cdk.Stack(app, "P08App");
  new elb.ApplicationLoadBalancer(s, "Alb", { vpc });
  new ec2.Instance(s, "Server", { vpc, instanceType: new ec2.InstanceType("t3.micro"), machineImage: ec2.MachineImage.latestAmazonLinux2023() });
  new rds.DatabaseInstance(s, "Db", { vpc, engine: rds.DatabaseInstanceEngine.POSTGRES });
}

// P09: WAF + Amplify + API Gateway(REST) + Lambda + Cognito
{
  const s = new cdk.Stack(app, "P09");
  const trigger = fn(s, "PreSignUp");
  new cdk.aws_cognito.UserPool(s, "Users", { lambdaTriggers: { preSignUp: trigger } });
  const api = new apigw.LambdaRestApi(s, "Api", { handler: fn(s, "Backend") });
  const web = new cdk.aws_amplify.CfnApp(s, "Web", { name: "Web", environmentVariables: [{ name: "API_URL", value: api.url }] });
  new waf.CfnWebACLAssociation(s, "Assoc", { webAclArn: acl(s, "WebAcl", "CLOUDFRONT").attrArn, resourceArn: web.attrArn });
}

// P10: HTTP API + Lambda + DynamoDB Streams + SNS + Secrets Manager
{
  const s = new cdk.Stack(app, "P10");
  const table = new ddb.Table(s, "Orders", { partitionKey: { name: "id", type: ddb.AttributeType.STRING }, stream: ddb.StreamViewType.NEW_IMAGE });
  const writer = fn(s, "Writer", { environment: { TABLE: table.tableName } });
  new cdk.aws_apigatewayv2.HttpApi(s, "Http", { defaultIntegration: new cdk.aws_apigatewayv2_integrations.HttpLambdaIntegration("Int", writer) });
  const reader = fn(s, "Stream");
  reader.addEventSource(new sources.DynamoEventSource(table, { startingPosition: lambda.StartingPosition.LATEST }));
  const topic = new sns.Topic(s, "Alerts");
  topic.addSubscription(new subs.LambdaSubscription(fn(s, "Notify")));
  new cdk.aws_secretsmanager.Secret(s, "ApiKey");
}

// P11: CloudFront + ALB + Auto Scaling(EC2) + Aurora
{
  const s = new cdk.Stack(app, "P11");
  const vpc = new ec2.Vpc(s, "Vpc", { maxAzs: 2, natGateways: 1 });
  const alb = new elb.ApplicationLoadBalancer(s, "Alb", { vpc, internetFacing: true });
  const group = new asg.AutoScalingGroup(s, "Web", { vpc, instanceType: new ec2.InstanceType("t3.micro"), machineImage: ec2.MachineImage.latestAmazonLinux2023() });
  alb.addListener("Http", { port: 80 }).addTargets("Web", { port: 80, targets: [group] });
  new cf.Distribution(s, "Cdn", { defaultBehavior: { origin: new origins.LoadBalancerV2Origin(alb) } });
  new rds.DatabaseCluster(s, "Aurora", { vpc, engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_16_6 }), writer: rds.ClusterInstance.serverlessV2("Writer") });
}

// P12: ECS Fargate + ALB + ElastiCache
{
  const s = new cdk.Stack(app, "P12");
  const vpc = new ec2.Vpc(s, "Vpc", { maxAzs: 2, natGateways: 1 });
  const task = new ecs.FargateTaskDefinition(s, "Task");
  task.addContainer("App", { image: ecs.ContainerImage.fromRegistry("nginx"), portMappings: [{ containerPort: 80 }] });
  const service = new ecs.FargateService(s, "Service", { cluster: new ecs.Cluster(s, "Cluster", { vpc }), taskDefinition: task });
  new elb.ApplicationLoadBalancer(s, "Alb", { vpc, internetFacing: true }).addListener("Http", { port: 80 }).addTargets("App", { port: 80, targets: [service] });
  new cdk.aws_elasticache.CfnServerlessCache(s, "Cache", { engine: "valkey", serverlessCacheName: "cache", subnetIds: vpc.privateSubnets.map((x) => x.subnetId) });
}

// P13: fck-nat（cdk-fck-nat と同じ構成 ID）と、ノード型の ElastiCache
{
  const s = new cdk.Stack(app, "P13");
  const vpc = new ec2.Vpc(s, "Vpc", { maxAzs: 2, natGateways: 0 });
  new asg.AutoScalingGroup(s, "FckNatAsg", { vpc, instanceType: new ec2.InstanceType("t4g.nano"), machineImage: ec2.MachineImage.latestAmazonLinux2023(), vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC } });
  const group = new cdk.aws_elasticache.CfnSubnetGroup(s, "CacheSubnets", { description: "cache", subnetIds: vpc.isolatedSubnets.map((x) => x.subnetId) });
  new cdk.aws_elasticache.CfnReplicationGroup(s, "Redis", { replicationGroupDescription: "redis", engine: "redis", cacheNodeType: "cache.t4g.micro", numCacheClusters: 2, cacheSubnetGroupName: group.ref });
}

// P14: ALB のターゲット（EC2 直接指定・Lambda・ルール）。ALB は別スタック
{
  const net = new cdk.Stack(app, "P14Net");
  const vpc = new ec2.Vpc(net, "Vpc", { maxAzs: 2, natGateways: 1 });
  const alb = new elb.ApplicationLoadBalancer(net, "Alb", { vpc });
  const listener = alb.addListener("Http", { port: 80, defaultAction: elb.ListenerAction.fixedResponse(404) });
  const s = new cdk.Stack(app, "P14App");
  const server = new ec2.Instance(s, "Server", { vpc, instanceType: new ec2.InstanceType("t3.micro"), machineImage: ec2.MachineImage.latestAmazonLinux2023() });
  const web = new elb.ApplicationTargetGroup(s, "WebTg", { vpc, port: 80, targets: [new cdk.aws_elasticloadbalancingv2_targets.InstanceTarget(server)] });
  const fnTg = new elb.ApplicationTargetGroup(s, "FnTg", { targets: [new cdk.aws_elasticloadbalancingv2_targets.LambdaTarget(fn(s, "Api"))] });
  new elb.ApplicationListenerRule(s, "WebRule", { listener, priority: 1, conditions: [elb.ListenerCondition.pathPatterns(["/web/*"])], action: elb.ListenerAction.forward([web]) });
  new elb.ApplicationListenerRule(s, "ApiRule", { listener, priority: 2, conditions: [elb.ListenerCondition.pathPatterns(["/api/*"])], action: elb.ListenerAction.forward([fnTg]) });
}

// P15: 同じ接続を持つ Lambda（f1〜f3）と、接続が違う Lambda（audit）
{
  const s = new cdk.Stack(app, "P15");
  const table = new ddb.Table(s, "Table", { partitionKey: { name: "id", type: ddb.AttributeType.STRING } });
  const topic = new sns.Topic(s, "Topic");
  for (const id of ["f3", "f1", "f2"]) topic.addSubscription(new subs.LambdaSubscription(fn(s, id, { environment: { TABLE: table.tableName } })));
  topic.addSubscription(new subs.LambdaSubscription(fn(s, "audit")));
}
