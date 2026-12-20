import { App } from "aws-cdk-lib";
import { MeguriStack } from "../lib/meguri-stack.js";

const app = new App();
const budgetEmail = app.node.tryGetContext("budgetEmail") as string | undefined;
// 予算のお知らせ（meguri-monthly）は、通知先を渡したときだけ作られる。渡さずに公開すると、本番の予算が消えるので、ここで止める。
// 予算なしで試したいときだけ -c allowNoBudget=true を付ける
if (!budgetEmail && app.node.tryGetContext("allowNoBudget") !== "true") {
  throw new Error(
    "予算の通知先がありません。-c budgetEmail=<通知先のメール> を付けてください（付けないと、本番の予算のお知らせが消えます）。" +
      "公開は scripts/deploy.sh を使うと、この確認をまとめて行います。",
  );
}

new MeguriStack(app, "Meguri", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: app.node.tryGetContext("region") ?? "ap-northeast-1" },
  budgetEmail,
  budgetUsd: Number(app.node.tryGetContext("budgetUsd") ?? 3),
  databaseUrlParam: "/meguri/database-url",
  description: "Meguri: Kyoto stamp-rally map (MIERUNE portfolio)",
});
