import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  SecretValue,
  Stack,
  StackProps
} from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as elasticache from "aws-cdk-lib/aws-elasticache";
import * as iam from "aws-cdk-lib/aws-iam";
import * as rds from "aws-cdk-lib/aws-rds";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface FoundationStackProps extends StackProps {
  githubRepository?: string;
  ephemeralDemo: boolean;
}

export class FoundationStack extends Stack {
  readonly vpc: ec2.Vpc;
  readonly applicationSecurityGroup: ec2.SecurityGroup;
  readonly loadBalancerSecurityGroup: ec2.SecurityGroup;
  readonly jobsBucket: s3.Bucket;
  readonly cloudfrontLogsBucket: s3.Bucket;
  readonly database: rds.DatabaseInstance;
  readonly redis: elasticache.CfnReplicationGroup;
  readonly apiRepository: ecr.Repository;
  readonly workerRepository: ecr.Repository;
  readonly webRepository: ecr.Repository;
  readonly redisAuthSecret: secretsmanager.Secret;
  readonly jwtAccessSecret: secretsmanager.Secret;
  readonly jwtRefreshSecret: secretsmanager.Secret;
  readonly razorpaySecret: secretsmanager.Secret;
  readonly githubDeploymentRole?: iam.Role;
  readonly githubPlanRole?: iam.Role;

  constructor(scope: Construct, id: string, props: FoundationStackProps) {
    super(scope, id, { ...props, terminationProtection: !props.ephemeralDemo });

    const publicAppOrigin = process.env.TASKFORGE_PUBLIC_APP_ORIGIN;

    this.vpc = new ec2.Vpc(this, "TaskForgeVpc", {
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        { name: "Public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "Application", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: "Data", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 }
      ]
    });

    this.applicationSecurityGroup = new ec2.SecurityGroup(this, "ApplicationSecurityGroup", {
      vpc: this.vpc,
      description: "TaskForge ECS tasks; ingress is limited to the ALB",
      allowAllOutbound: true
    });
    this.loadBalancerSecurityGroup = new ec2.SecurityGroup(this, "LoadBalancerSecurityGroup", {
      vpc: this.vpc,
      description: "TaskForge private ALB; reachable only from CloudFront origin-facing addresses",
      allowAllOutbound: true
    });
    this.loadBalancerSecurityGroup.addIngressRule(
      ec2.Peer.prefixList("pl-b8a742d1"),
      ec2.Port.tcp(80),
      "HTTP from CloudFront origin-facing network in ap-southeast-2"
    );
    this.applicationSecurityGroup.addIngressRule(this.loadBalancerSecurityGroup, ec2.Port.tcp(3000), "Web requests from ALB");
    this.applicationSecurityGroup.addIngressRule(this.loadBalancerSecurityGroup, ec2.Port.tcp(4000), "API requests from ALB");

    const databaseSecurityGroup = new ec2.SecurityGroup(this, "DatabaseSecurityGroup", {
      vpc: this.vpc,
      description: "TaskForge PostgreSQL; accessible only to application tasks",
      allowAllOutbound: false
    });
    databaseSecurityGroup.addIngressRule(this.applicationSecurityGroup, ec2.Port.tcp(5432), "PostgreSQL from ECS tasks");

    const redisSecurityGroup = new ec2.SecurityGroup(this, "RedisSecurityGroup", {
      vpc: this.vpc,
      description: "TaskForge Redis; accessible only to application tasks",
      allowAllOutbound: false
    });
    redisSecurityGroup.addIngressRule(this.applicationSecurityGroup, ec2.Port.tcp(6379), "Redis TLS from ECS tasks");

    this.jobsBucket = new s3.Bucket(this, "JobDataBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      versioned: false,
      removalPolicy: props.ephemeralDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      autoDeleteObjects: props.ephemeralDemo,
      cors: publicAppOrigin ? [{
        allowedOrigins: [publicAppOrigin],
        allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
        allowedHeaders: ["*"],
        exposedHeaders: ["ETag"],
        maxAge: 300
      }] : [],
      lifecycleRules: [
        { id: "ExpireUploadStaging", prefix: "staging/", expiration: Duration.days(1) },
        { id: "AbortIncompleteMultipartUploads", abortIncompleteMultipartUploadAfter: Duration.days(1) }
      ]
    });

    this.cloudfrontLogsBucket = new s3.Bucket(this, "CloudFrontLogsBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.OBJECT_WRITER,
      versioned: false,
      removalPolicy: props.ephemeralDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      autoDeleteObjects: props.ephemeralDemo,
      lifecycleRules: [{ id: "ExpireCloudFrontLogs", expiration: Duration.days(7) }]
    });

    this.database = new rds.DatabaseInstance(this, "TaskForgePostgres", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.of("16.16", "16") }),
      databaseName: "taskforge",
      credentials: rds.Credentials.fromGeneratedSecret("taskforge", {
        secretName: "taskforge/pilot/database",
        excludeCharacters: '"@/\\'
      }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc: this.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [databaseSecurityGroup],
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      multiAz: false,
      // The Skill Builder Free plan rejects RDS backup retention above zero.
      // Take a manual snapshot before teardown instead of upgrading the project.
      backupRetention: Duration.days(0),
      deletionProtection: !props.ephemeralDemo,
      publiclyAccessible: false,
      autoMinorVersionUpgrade: true,
      deleteAutomatedBackups: props.ephemeralDemo,
      removalPolicy: props.ephemeralDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN
    });

    this.redisAuthSecret = new secretsmanager.Secret(this, "RedisAuthSecret", {
      secretName: "taskforge/pilot/redis-auth",
      generateSecretString: { passwordLength: 48, excludePunctuation: true }
    });
    const redisSubnetGroup = new elasticache.CfnSubnetGroup(this, "RedisSubnetGroup", {
      description: "Private TaskForge Redis subnets",
      subnetIds: this.vpc.isolatedSubnets.map((subnet) => subnet.subnetId),
      cacheSubnetGroupName: "taskforge-pilot-redis"
    });
    this.redis = new elasticache.CfnReplicationGroup(this, "TaskForgeRedis", {
      replicationGroupDescription: "TaskForge BullMQ queue",
      engine: "redis",
      engineVersion: "7.0",
      cacheNodeType: "cache.t4g.micro",
      numCacheClusters: 1,
      cacheSubnetGroupName: redisSubnetGroup.cacheSubnetGroupName,
      securityGroupIds: [redisSecurityGroup.securityGroupId],
      port: 6379,
      atRestEncryptionEnabled: true,
      transitEncryptionEnabled: true,
      authToken: this.redisAuthSecret.secretValue.unsafeUnwrap(),
      automaticFailoverEnabled: false,
      multiAzEnabled: false,
      autoMinorVersionUpgrade: true
    });
    this.redis.addResourceDependency(redisSubnetGroup);

    const repositoryProps = {
      imageScanOnPush: true,
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      lifecycleRules: [{ maxImageCount: 10 }],
      removalPolicy: props.ephemeralDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      emptyOnDelete: props.ephemeralDemo
    };
    this.apiRepository = new ecr.Repository(this, "ApiRepository", { ...repositoryProps, repositoryName: "taskforge-api" });
    this.workerRepository = new ecr.Repository(this, "WorkerRepository", { ...repositoryProps, repositoryName: "taskforge-worker" });
    this.webRepository = new ecr.Repository(this, "WebRepository", { ...repositoryProps, repositoryName: "taskforge-web" });

    this.jwtAccessSecret = new secretsmanager.Secret(this, "JwtAccessSecret", {
      secretName: "taskforge/pilot/jwt-access",
      generateSecretString: { passwordLength: 64, excludePunctuation: true }
    });
    this.jwtRefreshSecret = new secretsmanager.Secret(this, "JwtRefreshSecret", {
      secretName: "taskforge/pilot/jwt-refresh",
      generateSecretString: { passwordLength: 64, excludePunctuation: true }
    });
    this.razorpaySecret = new secretsmanager.Secret(this, "RazorpayTestSecret", {
      secretName: "taskforge/pilot/razorpay-test",
      secretObjectValue: {
        keyId: SecretValue.unsafePlainText("REPLACE_WITH_RAZORPAY_TEST_KEY_ID"),
        keySecret: SecretValue.unsafePlainText("REPLACE_WITH_RAZORPAY_TEST_KEY_SECRET"),
        webhookSecret: SecretValue.unsafePlainText("REPLACE_WITH_RAZORPAY_TEST_WEBHOOK_SECRET")
      }
    });

    // CloudFront supplies the pilot's HTTPS hostname and certificate.

    if (props.githubRepository) {
      const provider = new iam.CfnOIDCProvider(this, "GitHubActionsProvider", {
        url: "https://token.actions.githubusercontent.com",
        clientIdList: ["sts.amazonaws.com"],
        thumbprintList: ["6938fd4d98bab03faadb97b34396831e3780aea1"]
      });
      this.githubDeploymentRole = new iam.Role(this, "GitHubActionsDeploymentRole", {
        roleName: "TaskForgeGitHubActionsDeploy",
        assumedBy: new iam.FederatedPrincipal(
          provider.attrArn,
          {
            StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
            StringLike: { "token.actions.githubusercontent.com:sub": `repo:${props.githubRepository}:environment:taskforge-pilot` }
          },
          "sts:AssumeRoleWithWebIdentity"
        ),
        description: "OIDC role for approved TaskForge pilot GitHub Actions deployments"
      });
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["sts:AssumeRole"],
        resources: [`arn:${Stack.of(this).partition}:iam::${Stack.of(this).account}:role/cdk-*`]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["cloudformation:DescribeStacks", "cloudformation:DescribeStackEvents", "cloudformation:GetTemplate", "cloudformation:ListStackResources"],
        resources: ["*"]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["freetier:GetAccountPlanState"],
        resources: ["*"]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: [`arn:${Stack.of(this).partition}:ssm:${Stack.of(this).region}:${Stack.of(this).account}:parameter/cdk-bootstrap/*/version`]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["ecr:GetAuthorizationToken"], resources: ["*"]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: [
          "ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:CompleteLayerUpload", "ecr:InitiateLayerUpload",
          "ecr:PutImage", "ecr:UploadLayerPart", "ecr:DescribeRepositories", "ecr:DescribeImages"
        ],
        resources: [this.apiRepository.repositoryArn, this.workerRepository.repositoryArn, this.webRepository.repositoryArn]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["ecs:RunTask", "ecs:DescribeTasks", "ecs:DescribeServices"], resources: ["*"]
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["iam:PassRole"],
        resources: [`arn:${Stack.of(this).partition}:iam::${Stack.of(this).account}:role/cdk-*`],
        conditions: { StringEquals: { "iam:PassedToService": "cloudformation.amazonaws.com" } }
      }));
      this.githubDeploymentRole.addToPolicy(new iam.PolicyStatement({
        actions: ["iam:PassRole"],
        resources: [`arn:${Stack.of(this).partition}:iam::${Stack.of(this).account}:role/TaskForgeApplication-*`],
        conditions: { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } }
      }));
      new CfnOutput(this, "GitHubActionsRoleArn", { value: this.githubDeploymentRole.roleArn });

      this.githubPlanRole = new iam.Role(this, "GitHubActionsPlanRole", {
        roleName: "TaskForgeGitHubActionsPlan",
        assumedBy: new iam.FederatedPrincipal(
          provider.attrArn,
          {
            StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
            StringLike: { "token.actions.githubusercontent.com:sub": `repo:${props.githubRepository}:ref:refs/heads/main` }
          },
          "sts:AssumeRoleWithWebIdentity"
        ),
        description: "Read-only OIDC role for TaskForge CDK deployment plans"
      });
      this.githubPlanRole.addToPolicy(new iam.PolicyStatement({
        actions: [
          "cloudformation:DescribeChangeSet", "cloudformation:DescribeStackEvents", "cloudformation:DescribeStackResources",
          "cloudformation:DescribeStacks", "cloudformation:GetTemplate", "cloudformation:ListChangeSets",
          "cloudformation:ListExports", "cloudformation:ListStackResources", "cloudformation:ListStacks",
          "freetier:GetAccountPlanState"
        ],
        resources: ["*"]
      }));
      this.githubPlanRole.addToPolicy(new iam.PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: [`arn:${Stack.of(this).partition}:ssm:${Stack.of(this).region}:${Stack.of(this).account}:parameter/cdk-bootstrap/*/version`]
      }));
      new CfnOutput(this, "GitHubActionsPlanRoleArn", { value: this.githubPlanRole.roleArn });
    }

    new CfnOutput(this, "JobBucketName", { value: this.jobsBucket.bucketName });
    new CfnOutput(this, "CloudFrontLogsBucketName", { value: this.cloudfrontLogsBucket.bucketName });
    new CfnOutput(this, "ApiRepositoryUri", { value: this.apiRepository.repositoryUri });
    new CfnOutput(this, "WorkerRepositoryUri", { value: this.workerRepository.repositoryUri });
    new CfnOutput(this, "WebRepositoryUri", { value: this.webRepository.repositoryUri });
    new CfnOutput(this, "DatabaseEndpoint", { value: this.database.instanceEndpoint.hostname });
    new CfnOutput(this, "RedisEndpoint", { value: this.redis.attrPrimaryEndPointAddress });
  }
}
