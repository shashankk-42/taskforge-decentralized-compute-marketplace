import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { test } from "node:test";
import { FoundationStack } from "../lib/foundation-stack.js";
import { ApplicationStack } from "../lib/application-stack.js";

process.env.TASKFORGE_PUBLIC_APP_ORIGIN = "https://taskforge-test.cloudfront.net";
const app = new App();
const env = { account: "111111111111", region: "ap-southeast-2" };
const foundation = new FoundationStack(app, "FoundationTest", {
  env,
  ephemeralDemo: false
});
const application = new ApplicationStack(app, "ApplicationTest", {
  env,
  ephemeralDemo: false,
  foundation
});
const foundationTemplate = Template.fromStack(foundation);
const applicationTemplate = Template.fromStack(application);
delete process.env.TASKFORGE_PUBLIC_APP_ORIGIN;

test("foundation stores job objects privately and retains data", () => {
  foundationTemplate.hasResourceProperties("AWS::S3::Bucket", {
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true
    },
    BucketEncryption: Match.anyValue(),
    CorsConfiguration: Match.objectLike({ CorsRules: Match.arrayWith([
      Match.objectLike({ AllowedOrigins: ["https://taskforge-test.cloudfront.net"] })
    ]) })
  });
  foundationTemplate.hasResource("AWS::S3::BucketPolicy", Match.anyValue());
  foundationTemplate.hasResourceProperties("AWS::RDS::DBInstance", {
    PubliclyAccessible: false,
    DeletionProtection: true,
    BackupRetentionPeriod: 0,
    MultiAZ: false
  });
  foundationTemplate.hasResourceProperties("AWS::ElastiCache::ReplicationGroup", {
    TransitEncryptionEnabled: true,
    AtRestEncryptionEnabled: true,
    NumCacheClusters: 1
  });
  foundationTemplate.resourceCountIs("AWS::Lambda::Function", 0);
});

test("application uses CloudFront HTTPS and a private ALB for three private Fargate services", () => {
  applicationTemplate.resourceCountIs("AWS::ECS::Service", 3);
  applicationTemplate.hasResourceProperties("AWS::ECS::Service", {
    NetworkConfiguration: {
      AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: "DISABLED" })
    }
  });
  applicationTemplate.hasResourceProperties("AWS::WAFv2::WebACL", {
    Scope: "REGIONAL",
    Rules: Match.arrayWith([
      Match.objectLike({ Name: "PerIpRateLimit", Statement: { RateBasedStatement: Match.objectLike({
        Limit: 300,
        AggregateKeyType: "FORWARDED_IP",
        ForwardedIPConfig: { HeaderName: "X-TaskForge-Client-IP", FallbackBehavior: "NO_MATCH" }
      }) }, Action: { Count: {} } })
    ])
  });
  applicationTemplate.hasResource("AWS::WAFv2::WebACLAssociation", Match.anyValue());
  applicationTemplate.hasResourceProperties("AWS::ElasticLoadBalancingV2::LoadBalancer", {
    Scheme: "internal",
    Type: "application"
  });
  applicationTemplate.hasResourceProperties("AWS::CloudFront::Distribution", {
    DistributionConfig: Match.objectLike({
      Enabled: true,
      DefaultCacheBehavior: Match.objectLike({
        ViewerProtocolPolicy: "redirect-to-https",
        CachePolicyId: Match.anyValue(),
        FunctionAssociations: Match.arrayWith([Match.objectLike({ EventType: "viewer-request", FunctionARN: Match.anyValue() })])
      })
    })
  });
  applicationTemplate.hasResourceProperties("AWS::CloudFront::Distribution", {
    DistributionConfig: Match.objectLike({ Logging: Match.objectLike({ Bucket: Match.anyValue(), Prefix: "cloudfront/" }) })
  });
  applicationTemplate.hasOutput("TaskForgeUrl", { Value: Match.anyValue() });
  applicationTemplate.hasResourceProperties("AWS::ElasticLoadBalancingV2::ListenerRule", {
    Conditions: Match.arrayWith([
      Match.objectLike({ Field: "path-pattern", PathPatternConfig: { Values: ["/api/*", "/health"] } })
    ])
  });
  applicationTemplate.resourceCountIs("AWS::Lambda::Function", 0);
});
