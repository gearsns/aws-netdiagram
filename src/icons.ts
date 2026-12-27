import waf from "aws-icons/icons/architecture-service/AWSWAF.svg?raw";
import apigw from "aws-icons/icons/architecture-service/AmazonAPIGateway.svg?raw";
import lambda from "aws-icons/icons/architecture-service/AWSLambda.svg?raw";
import cloudfront from "aws-icons/icons/architecture-service/AmazonCloudFront.svg?raw";
import dynamodb from "aws-icons/icons/architecture-service/AmazonDynamoDB.svg?raw";
import s3 from "aws-icons/icons/architecture-service/AmazonSimpleStorageService.svg?raw";
import sqs from "aws-icons/icons/architecture-service/AmazonSimpleQueueService.svg?raw";
import sns from "aws-icons/icons/architecture-service/AmazonSimpleNotificationService.svg?raw";
import ec2 from "aws-icons/icons/architecture-service/AmazonEC2.svg?raw";
import rds from "aws-icons/icons/architecture-service/AmazonRDS.svg?raw";
import lb from "aws-icons/icons/architecture-service/ElasticLoadBalancing.svg?raw";
import igw from "aws-icons/icons/resource/AmazonVPCInternetGateway.svg?raw";
import nat from "aws-icons/icons/resource/AmazonVPCNATGateway.svg?raw";
import endpoint from "aws-icons/icons/resource/AmazonVPCEndpoints.svg?raw";
import stepfunctions from "aws-icons/icons/architecture-service/AWSStepFunctions.svg?raw";
import batch from "aws-icons/icons/architecture-service/AWSBatch.svg?raw";
import cognito from "aws-icons/icons/architecture-service/AmazonCognito.svg?raw";
import eventbridge from "aws-icons/icons/architecture-service/AmazonEventBridge.svg?raw";
import secrets from "aws-icons/icons/architecture-service/AWSSecretsManager.svg?raw";
import asg from "aws-icons/icons/architecture-service/AmazonEC2AutoScaling.svg?raw";
import ecs from "aws-icons/icons/architecture-service/AmazonElasticContainerService.svg?raw";
import elasticache from "aws-icons/icons/architecture-service/AmazonElastiCache.svg?raw";
import ses from "aws-icons/icons/architecture-service/AmazonSimpleEmailService.svg?raw";
import firehose from "aws-icons/icons/architecture-service/AmazonDataFirehose.svg?raw";
import user from "aws-icons/icons/resource/User.svg?raw";
import amplify from "aws-icons/icons/architecture-service/AWSAmplify.svg?raw";

// drawio は draw.io 内蔵の AWS シェイプ名
const i = (title: string, svg: string, drawio: string, color: string, plain = false) => ({ title, svg, drawio, color, plain });
export const icons = {
  waf: i("WAF", waf, "waf", "#DD344C"),
  apigw: i("API Gateway", apigw, "api_gateway", "#E7157B"),
  lambda: i("Lambda", lambda, "lambda", "#ED7100"),
  cloudfront: i("CloudFront", cloudfront, "cloudfront", "#8C4FFF"),
  dynamodb: i("DynamoDB", dynamodb, "dynamodb", "#C925D1"),
  s3: i("S3", s3, "s3", "#7AA116"),
  sqs: i("SQS", sqs, "sqs", "#E7157B"),
  sns: i("SNS", sns, "sns", "#E7157B"),
  ec2: i("EC2", ec2, "ec2", "#ED7100"),
  rds: i("RDS", rds, "rds", "#C925D1"),
  lb: i("Load Balancer", lb, "elastic_load_balancing", "#8C4FFF"),
  igw: i("Internet Gateway", igw, "internet_gateway", "#8C4FFF", true),
  nat: i("NAT Gateway", nat, "nat_gateway", "#8C4FFF", true),
  endpoint: i("VPC Endpoint", endpoint, "endpoints", "#8C4FFF", true),
  stepfunctions: i("Step Functions", stepfunctions, "step_functions", "#E7157B"),
  batch: i("Batch", batch, "batch", "#ED7100"),
  cognito: i("Cognito", cognito, "cognito", "#DD344C"),
  eventbridge: i("EventBridge", eventbridge, "eventbridge", "#E7157B"),
  secrets: i("Secrets Manager", secrets, "secrets_manager", "#DD344C"),
  asg: i("Auto Scaling", asg, "auto_scaling2", "#ED7100"),
  fcknat: i("fck-nat (ASG)", asg, "auto_scaling2", "#ED7100"),
  ecs: i("ECS", ecs, "ecs", "#ED7100"),
  elasticache: i("ElastiCache", elasticache, "elasticache", "#C925D1"),
  user: i("User", user, "user", "#232F3E", true),
  amplify: i("Amplify", amplify, "amplify", "#DD344C"),
  ses: i("SES", ses, "simple_email_service", "#DD344C"),
  firehose: i("Data Firehose", firehose, "kinesis_data_firehose", "#8C4FFF"),
};
export type Type = keyof typeof icons;
