import { App, Tags } from "aws-cdk-lib";
import { FoundationStack } from "../lib/foundation-stack.js";
import { ApplicationStack } from "../lib/application-stack.js";

const region = "ap-southeast-2";
const account = process.env.CDK_DEFAULT_ACCOUNT;
const githubRepository = process.env.GITHUB_REPOSITORY || "shashankk-42/taskforge-decentralized-compute-marketplace";
const ephemeralDemo = process.env.TASKFORGE_EPHEMERAL_DEMO === "true";

const app = new App();
const env = { account, region };
const foundation = new FoundationStack(app, "TaskForgeFoundation", {
  env,
  githubRepository,
  ephemeralDemo
});
const application = new ApplicationStack(app, "TaskForgeApplication", {
  env,
  ephemeralDemo,
  foundation
});
application.addStackDependency(foundation);

Tags.of(app).add("Project", "TaskForge");
Tags.of(app).add("Environment", "pilot");
