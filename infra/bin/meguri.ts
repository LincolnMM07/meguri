import { App } from "aws-cdk-lib";
import { MeguriStack } from "../lib/meguri-stack.js";

const app = new App();
const budgetEmail = app.node.tryGetContext("budgetEmail") as string | undefined;

new MeguriStack(app, "Meguri", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: app.node.tryGetContext("region") ?? "ap-northeast-1" },
  budgetEmail,
  budgetUsd: Number(app.node.tryGetContext("budgetUsd") ?? 3),
  databaseUrlParam: "/meguri/database-url",
  description: "Meguri: Kyoto stamp-rally map (MIERUNE portfolio)",
});
