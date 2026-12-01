import {
  CfnOutput,
  Duration,
  Fn,
  RemovalPolicy,
  Stack,
  StackProps
} from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as wafv2 from "aws-cdk-lib/aws-wafv2";
import { Construct } from "constructs";
import { FoundationStack } from "./foundation-stack.js";

export interface ApplicationStackProps extends StackProps {
  ephemeralDemo: boolean;
  foundation: FoundationStack;
}

export class ApplicationStack extends Stack {
  constructor(scope: Construct, id: string, props: ApplicationStackProps) {
    super(scope, id, props);
    const { foundation } = props;
    const imageTag = process.env.IMAGE_TAG || this.node.tryGetContext("imageTag") || "bootstrap";
    const cluster = new ecs.Cluster(this, "TaskForgeCluster", {
      vpc: foundation.vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED
    });
    const taskLog = (name: string) => new logs.LogGroup(this, `${name}LogGroup`, {
      logGroupName: `/taskforge/pilot/${name.toLowerCase()}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY
    });
    const makeTask = (id: string, cpu: number, memoryMiB: number) => new ecs.FargateTaskDefinition(this, `${id}TaskDefinition`, {
      cpu,
      memoryLimitMiB: memoryMiB,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX
      }
    });
    const dbEnvironment = {
      DB_HOST: foundation.database.instanceEndpoint.hostname,
      DB_PORT: "5432",
      DB_NAME: "taskforge",
      DB_SSL: "true"
    };
    const commonEnvironment = {
      NODE_ENV: "production",
      AWS_REGION: "ap-southeast-2",
      REDIS_HOST: foundation.redis.attrPrimaryEndPointAddress,
      REDIS_PORT: "6379",
      REDIS_TLS: "true",
      ...dbEnvironment
    };
    const databaseSecret = foundation.database.secret;
    if (!databaseSecret) throw new Error("CDK did not create the PostgreSQL credentials secret");
    const databaseSecrets = {
      DB_USER: ecs.Secret.fromSecretsManager(databaseSecret, "username"),
      DB_PASSWORD: ecs.Secret.fromSecretsManager(databaseSecret, "password")
    };
    const redisSecrets = {
      REDIS_PASSWORD: ecs.Secret.fromSecretsManager(foundation.redisAuthSecret)
    };
    const apiSecrets = {
      ...databaseSecrets,
      ...redisSecrets,
      JWT_ACCESS_SECRET: ecs.Secret.fromSecretsManager(foundation.jwtAccessSecret),
      JWT_REFRESH_SECRET: ecs.Secret.fromSecretsManager(foundation.jwtRefreshSecret),
      RAZORPAY_KEY_ID: ecs.Secret.fromSecretsManager(foundation.razorpaySecret, "keyId"),
      RAZORPAY_KEY_SECRET: ecs.Secret.fromSecretsManager(foundation.razorpaySecret, "keySecret"),
      RAZORPAY_WEBHOOK_SECRET: ecs.Secret.fromSecretsManager(foundation.razorpaySecret, "webhookSecret")
    };

    const webTask = makeTask("Web", 512, 1024);
    const webContainer = webTask.addContainer("Web", {
      image: ecs.ContainerImage.fromEcrRepository(foundation.webRepository, imageTag),
      environment: { NODE_ENV: "production", PORT: "3000", HOSTNAME: "0.0.0.0", NEXT_TELEMETRY_DISABLED: "1" },
      logging: ecs.LogDrivers.awsLogs({ logGroup: taskLog("Web"), streamPrefix: "web" }),
      healthCheck: {
        command: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],
        interval: Duration.seconds(30), timeout: Duration.seconds(5), retries: 3, startPeriod: Duration.seconds(60)
      }
    });
    webContainer.addPortMappings({ containerPort: 3000, protocol: ecs.Protocol.TCP });

    const apiTask = makeTask("Api", 512, 1024);
    apiTask.taskRole.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      resources: [
        foundation.jobsBucket.arnForObjects("jobs/*"),
        foundation.jobsBucket.arnForObjects("staging/jobs/*")
      ]
    }));
    const apiContainer = apiTask.addContainer("Api", {
      image: ecs.ContainerImage.fromEcrRepository(foundation.apiRepository, imageTag),
      environment: {
        ...commonEnvironment,
        PORT: "4000",
        PUBLIC_APP_ORIGIN: process.env.TASKFORGE_PUBLIC_APP_ORIGIN || "https://pending.invalid",
        S3_BUCKET: foundation.jobsBucket.bucketName,
        JWT_ACCESS_TTL: "15m",
        JWT_REFRESH_TTL: "30d"
      },
      secrets: apiSecrets,
      logging: ecs.LogDrivers.awsLogs({ logGroup: taskLog("Api"), streamPrefix: "api" }),
      healthCheck: {
        command: ["CMD-SHELL", "wget -qO- http://127.0.0.1:4000/health >/dev/null || exit 1"],
        interval: Duration.seconds(30), timeout: Duration.seconds(5), retries: 3, startPeriod: Duration.seconds(60)
      }
    });
    apiContainer.addPortMappings({ containerPort: 4000, protocol: ecs.Protocol.TCP });

    const workerTask = makeTask("Worker", 256, 512);
    workerTask.taskRole.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ["s3:DeleteObject"],
      resources: [
        foundation.jobsBucket.arnForObjects("jobs/*"),
        foundation.jobsBucket.arnForObjects("staging/jobs/*")
      ]
    }));
    const workerContainer = workerTask.addContainer("Worker", {
      image: ecs.ContainerImage.fromEcrRepository(foundation.workerRepository, imageTag),
      environment: { ...commonEnvironment, S3_BUCKET: foundation.jobsBucket.bucketName },
      secrets: { ...databaseSecrets, ...redisSecrets },
      logging: ecs.LogDrivers.awsLogs({ logGroup: taskLog("Worker"), streamPrefix: "worker" })
    });

    const migrationTask = makeTask("Migration", 256, 512);
    migrationTask.addContainer("Migration", {
      image: ecs.ContainerImage.fromEcrRepository(foundation.apiRepository, imageTag),
      command: [
        "sh", "-c",
        Fn.sub('export DATABASE_URL="postgresql://\${!DB_USER}:\${!DB_PASSWORD}@\${!DB_HOST}:\${!DB_PORT}/\${!DB_NAME}?schema=public&sslmode=require" && pnpm --filter @taskforge/db db:deploy')
      ],
      environment: { ...dbEnvironment, NODE_ENV: "production" },
      secrets: databaseSecrets,
      logging: ecs.LogDrivers.awsLogs({ logGroup: taskLog("Migration"), streamPrefix: "migration" })
    });

    const webService = new ecs.FargateService(this, "WebService", {
      cluster, taskDefinition: webTask, desiredCount: 1,
      assignPublicIp: false,
      securityGroups: [foundation.applicationSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      circuitBreaker: { rollback: true }, minHealthyPercent: 100, maxHealthyPercent: 200
    });
    const apiService = new ecs.FargateService(this, "ApiService", {
      cluster, taskDefinition: apiTask, desiredCount: 1,
      assignPublicIp: false,
      securityGroups: [foundation.applicationSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      circuitBreaker: { rollback: true }, minHealthyPercent: 100, maxHealthyPercent: 200
    });
    const workerService = new ecs.FargateService(this, "WorkerService", {
      cluster, taskDefinition: workerTask, desiredCount: 1,
      assignPublicIp: false,
      securityGroups: [foundation.applicationSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      circuitBreaker: { rollback: true }, minHealthyPercent: 100, maxHealthyPercent: 200
    });
    void workerContainer;

    const loadBalancer = new elbv2.ApplicationLoadBalancer(this, "TaskForgeAlb", {
      vpc: foundation.vpc,
      internetFacing: false,
      securityGroup: foundation.loadBalancerSecurityGroup,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }
    });
    const webTarget = new elbv2.ApplicationTargetGroup(this, "WebTargetGroup", {
      vpc: foundation.vpc, port: 3000, protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP, targets: [webService],
      healthCheck: { path: "/", healthyHttpCodes: "200-399", interval: Duration.seconds(30) }
    });
    const apiTarget = new elbv2.ApplicationTargetGroup(this, "ApiTargetGroup", {
      vpc: foundation.vpc, port: 4000, protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP, targets: [apiService],
      healthCheck: { path: "/health", healthyHttpCodes: "200", interval: Duration.seconds(30) }
    });
    const httpListener = loadBalancer.addListener("HttpListener", {
      port: 80,
      open: false,
      defaultTargetGroups: [webTarget]
    });
    httpListener.addTargetGroups("ApiPathRouting", {
      priority: 10,
      conditions: [elbv2.ListenerCondition.pathPatterns(["/api/*", "/health"])],
      targetGroups: [apiTarget]
    });

    const wafLogGroup = new logs.LogGroup(this, "WafLogGroup", {
      logGroupName: "aws-waf-logs-taskforge-pilot",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY
    });
    new logs.CfnResourcePolicy(this, "WafLogDeliveryPolicy", {
      policyName: "TaskForgeWafLogDelivery",
      policyDocument: JSON.stringify({
        Version: "2012-10-17",
        Statement: [{
          Effect: "Allow",
          Principal: { Service: "delivery.logs.amazonaws.com" },
          Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
          Resource: `${wafLogGroup.logGroupArn}:*`,
          Condition: {
            StringEquals: { "aws:SourceAccount": Stack.of(this).account },
            ArnLike: { "aws:SourceArn": `arn:${Stack.of(this).partition}:logs:${Stack.of(this).region}:${Stack.of(this).account}:*` }
          }
        }]
      })
    });
    const metric = (name: string) => ({ cloudWatchMetricsEnabled: true, metricName: name, sampledRequestsEnabled: true });
    const webAcl = new wafv2.CfnWebACL(this, "TaskForgeWebAcl", {
      name: "taskforge-pilot-web-acl",
      scope: "REGIONAL",
      defaultAction: { allow: {} },
      visibilityConfig: metric("TaskForgePilotWebAcl"),
      rules: [
        {
          name: "AWSCommonRules", priority: 0,
          overrideAction: { none: {} },
          statement: { managedRuleGroupStatement: { name: "AWSManagedRulesCommonRuleSet", vendorName: "AWS" } },
          visibilityConfig: metric("TaskForgeCommonRules")
        },
        {
          name: "AWSKnownBadInputs", priority: 1,
          overrideAction: { none: {} },
          statement: { managedRuleGroupStatement: { name: "AWSManagedRulesKnownBadInputsRuleSet", vendorName: "AWS" } },
          visibilityConfig: metric("TaskForgeKnownBadInputs")
        },
        {
          name: "AWSIpReputation", priority: 2,
          overrideAction: { none: {} },
          statement: { managedRuleGroupStatement: { name: "AWSManagedRulesAmazonIpReputationList", vendorName: "AWS" } },
          visibilityConfig: metric("TaskForgeIpReputation")
        },
        {
          name: "PerIpRateLimit", priority: 3,
          // Start in Count mode; switch to Block after reviewing pilot traffic.
          action: { count: {} },
          statement: {
            rateBasedStatement: {
              limit: 300,
              aggregateKeyType: "FORWARDED_IP",
              evaluationWindowSec: 300,
              forwardedIpConfig: { headerName: "X-TaskForge-Client-IP", fallbackBehavior: "NO_MATCH" }
            }
          },
          visibilityConfig: metric("TaskForgeRateLimit")
        }
      ]
    });
    new wafv2.CfnWebACLAssociation(this, "TaskForgeWebAclAssociation", {
      resourceArn: loadBalancer.loadBalancerArn,
      webAclArn: webAcl.attrArn
    });
    const wafLogging = new wafv2.CfnLoggingConfiguration(this, "TaskForgeWafLogging", {
      resourceArn: webAcl.attrArn,
      logDestinationConfigs: [wafLogGroup.logGroupArn]
    });
    wafLogging.addPropertyOverride("RedactedFields", [
      { SingleHeader: { Name: "authorization" } },
      { SingleHeader: { Name: "cookie" } }
    ]);

    const clientIpFunction = new cloudfront.Function(this, "TrustedClientIpFunction", {
      functionName: "taskforge-pilot-client-ip",
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  request.headers['x-taskforge-client-ip'] = { value: event.viewer.ip };
  return request;
}`),
      comment: "Overwrite viewer-supplied client IP with the CloudFront viewer IP before forwarding to the private ALB."
    });

    const distribution = new cloudfront.Distribution(this, "TaskForgeDistribution", {
      defaultBehavior: {
        origin: origins.VpcOrigin.withApplicationLoadBalancer(loadBalancer, {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          httpPort: 80
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [{
          eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          function: clientIpFunction
        }],
        compress: true
      },
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      logBucket: foundation.cloudfrontLogsBucket,
      logFilePrefix: "cloudfront/",
      logIncludesCookies: false,
      comment: "TaskForge pilot HTTPS entry point"
    });

    new CfnOutput(this, "TaskForgeUrl", { value: `https://${distribution.distributionDomainName}` });
    new CfnOutput(this, "CloudFrontDistributionId", { value: distribution.distributionId });
    new CfnOutput(this, "LoadBalancerDnsName", { value: loadBalancer.loadBalancerDnsName });
    new CfnOutput(this, "EcsClusterName", { value: cluster.clusterName });
    new CfnOutput(this, "MigrationTaskDefinitionArn", { value: migrationTask.taskDefinitionArn });
    new CfnOutput(this, "WebServiceName", { value: webService.serviceName });
    new CfnOutput(this, "ApiServiceName", { value: apiService.serviceName });
    new CfnOutput(this, "WorkerServiceName", { value: workerService.serviceName });
    new CfnOutput(this, "PrivateSubnetIds", { value: foundation.vpc.privateSubnets.map((subnet) => subnet.subnetId).join(",") });
    new CfnOutput(this, "TaskSecurityGroupId", { value: foundation.applicationSecurityGroup.securityGroupId });
  }
}
