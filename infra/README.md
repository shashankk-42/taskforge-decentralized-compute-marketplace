# TaskForge AWS capstone pilot

TaskForge's web app, API, queue worker, PostgreSQL database, Redis queue, and job-file storage run in `ap-southeast-2`. Lender agents connect to TaskForge over HTTPS, download jobs, run them in restricted Docker containers on the lenders' physical GPUs, and upload results. AWS does not run ML training or other borrower jobs.

The browser endpoint is the CloudFront-generated `*.cloudfront.net` hostname. No purchased domain or Route 53 zone is needed. The ALB is private and CloudFront provides the public HTTPS viewer connection. This pilot uses AWS Free plan credits where eligible; that does not mean all usage is free. NAT Gateway, ALB, WAF, RDS, Redis, CloudFront, logs, and data can consume credits while provisioned. Do not upgrade the project. Keep the pilot up only for the demo window and check AWS Settings > Billing during use.

## Prerequisites and safety checks

- Confirm AWS Settings > View all projects > Overview > Additional Info shows `ap-southeast-2` and AWS Settings > Billing shows the project is still on the Free plan with credits remaining.
- Use the `taskforge-capstone` AWS CLI profile. Do not use static AWS keys in GitHub.
- Install Node.js 20, Corepack/pnpm 9.12+, Docker Desktop, and AWS CLI.
- Keep Razorpay in test mode. Live payment credentials are out of scope.
- Preserve existing worktree changes. Do not commit `.env*`, `taskforge-local/`, local build output, or credentials.

Read-only checks before changing AWS:

```powershell
aws sts get-caller-identity --profile taskforge-capstone
aws configure get region --profile taskforge-capstone
aws freetier get-account-plan-state --profile taskforge-capstone --region ap-southeast-2
```

Verify the identity is the intended Skill Builder project, the region is `ap-southeast-2`, the plan type is `FREE`, and credits remain positive. If any check fails, stop before bootstrap/deploy.

## Local validation

From the repository root:

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm lint
corepack pnpm test
corepack pnpm build
corepack pnpm infra:test
corepack pnpm infra:synth
docker build -f docker/api.Dockerfile -t taskforge-api:local .
docker build -f docker/worker.Dockerfile -t taskforge-worker:local .
docker build -f docker/web.Dockerfile -t taskforge-web:local .
```

CI runs these checks and builds all three images on pull requests and pushes to `main`.

## First deployment: bootstrap and Foundation

The GitHub OIDC deployment roles do not exist until the Foundation stack is deployed once. Perform this initial setup manually from the canonical repository `shashankk-42/taskforge-decentralized-compute-marketplace` after reviewing the branch contents and ensuring Vercel is disconnected from that repository.

1. In PowerShell, set the local AWS profile, region, repository name, and pilot teardown mode. The ephemeral flag configures RDS, S3, and ECR for deletion at teardown; do not change it between deployment and cleanup.

   ```powershell
   $env:AWS_PROFILE = "taskforge-capstone"
   $env:AWS_REGION = "ap-southeast-2"
   $env:CDK_DEFAULT_REGION = "ap-southeast-2"
   $env:TASKFORGE_EPHEMERAL_DEMO = "true"
   $env:GITHUB_REPOSITORY = "shashankk-42/taskforge-decentralized-compute-marketplace"
   aws sts get-caller-identity
   aws freetier get-account-plan-state --region ap-southeast-2
   ```

2. Build CDK, run assertions, and synthesize. Review the synthesized templates, especially IAM roles, networking, deletion policies, and WAF, before deploying.

   ```powershell
   corepack pnpm infra:test
   corepack pnpm infra:synth
   ```

3. Review the CDK bootstrap template/diff, then bootstrap only after accepting creation of the CDK support bucket, ECR asset repository, and deployment roles. Keep the `CDKToolkit` stack after the demo so future CDK operations work.

   ```powershell
   $accountId = aws sts get-caller-identity --query Account --output text
   corepack pnpm --filter @taskforge/infra exec cdk bootstrap "aws://$accountId/ap-southeast-2"
   ```

4. Review and deploy Foundation. It creates networking, NAT, private job/log buckets, PostgreSQL, Redis, ECR repositories, Secrets Manager values, and the GitHub OIDC provider and roles. This starts billable resources.

   ```powershell
   corepack pnpm --filter @taskforge/infra exec cdk diff TaskForgeFoundation
   corepack pnpm --filter @taskforge/infra exec cdk deploy TaskForgeFoundation
   ```

5. Record the outputs `GitHubActionsPlanRoleArn` and `GitHubActionsRoleArn`. In the GitHub repository settings, add repository variables `AWS_PLAN_ROLE_ARN` and `AWS_DEPLOY_ROLE_ARN` with those values. Create a GitHub Environment named `taskforge-pilot`, require an approved reviewer, and restrict deployment to the `main` branch. The plan role is read-only and limited by OIDC to `main`; the deployment role is trusted only for the protected environment.

## Publish source and enable approved deployments

1. Push the reviewed TaskForge application, CDK infrastructure, lockfile, and workflow changes to a review branch. Do not include `.env*`, `taskforge-local/`, build output, or local data. Open a PR and wait for CI. Merge to `main` only after reviewing the diff.
2. In GitHub Actions, manually run **Deploy TaskForge pilot** from `main`. The plan job verifies the AWS Free plan and remaining credits, then uploads a template-based CDK diff artifact (read-only and less precise about replacements). Review that artifact before approving the protected `taskforge-pilot` deployment job; the deployment role also recomputes a full CDK diff before changes.
3. Approve the job only if the diff matches the pilot. The workflow deploys Foundation, builds and pushes immutable SHA-tagged API/worker/web images to ECR, then deploys the Application stack. It then reads the CloudFront URL, configures the exact allowed S3 CORS origin, and redeploys the stacks with the canonical browser origin. It does not use CDK hotswap.
4. The workflow runs Prisma migrations as a one-off ECS task and waits for the ECS services to stabilize. It fails closed if the project is no longer on the Free plan or has no remaining credits.

## Application setup and verification

- Open the `TaskForgeUrl` output from `TaskForgeApplication`; confirm `/health` returns HTTP 200.
- In Secrets Manager, replace the `REPLACE_WITH_RAZORPAY_TEST_*` values in `taskforge/pilot/razorpay-test` with test-mode values before testing payment flows. Never paste secrets into GitHub variables or chat.
- Verify signup/sign-in, marketplace, borrower upload, lender polling, job status, result upload/download, wallet behavior, and Razorpay test checkout/webhook.
- The regional WAF rate rule starts in Count mode at 300 requests per 5 minutes. Review its CloudWatch/WAF logs against real demo traffic; only after confirming it does not affect legitimate users, change that rule to Block mode and redeploy.
- Use a small, non-sensitive ZIP. Confirm the lender agent receives the job and the GPU workload runs locally on the lender's actual GPU. AWS only hosts orchestration and files. Confirm the job container has no network, is read-only, is resource-limited, drops capabilities, and receives no AWS credentials.
- Review ECS/application, WAF, and CloudFront logs and check AWS Settings > Billing/credits during the demo.

The CloudFront viewer protocol redirects to HTTPS. The CloudFront-to-ALB origin connection uses HTTP inside the VPC because this deployment has no custom domain/origin certificate. The ALB security group allows the CloudFront origin-facing managed prefix list only; tasks, RDS, and Redis have no public IPs.

## Teardown after the demo

1. Export any database records, job inputs/results, and logs that must be retained; verify the exports before teardown.
2. Keep `TASKFORGE_EPHEMERAL_DEMO=true` and the same repo/region settings. Review the destroy change set and then destroy Application followed by Foundation:

   ```powershell
   corepack pnpm --filter @taskforge/infra exec cdk diff TaskForgeApplication
   corepack pnpm --filter @taskforge/infra exec cdk destroy TaskForgeApplication
   corepack pnpm --filter @taskforge/infra exec cdk diff TaskForgeFoundation
   corepack pnpm --filter @taskforge/infra exec cdk destroy TaskForgeFoundation
   ```

3. Keep `CDKToolkit`. Verify no TaskForge NAT gateway, ALB, ECS services, RDS, ElastiCache, CloudFront distribution, S3 objects, or ECR images remain. Recheck AWS Settings > Billing and remaining credits.

Future features can be implemented on branches, validated by CI, and shipped with a reviewed CDK diff plus the same manual approval gate. Redeploying after teardown may create a new CloudFront hostname.
> **Skill Builder Free plan:** RDS rejected automated backup retention above zero during deployment. The pilot therefore disables automated RDS backups to stay on the Free plan. Before destroying the Foundation stack after the demo, create and verify a manual DB snapshot and export required records. No plan upgrade is required.

