/**
 * Meguri の AWS 構成（CDK）
 *
 *   利用者 ──▶ CloudFront ──┬─▶ S3（画面・spots.geojson。見るだけのものはここから配る）
 *                          └─▶ /api/* ──▶ Lambda（Hono）──▶ Supabase の PostGIS
 *
 * - DB の接続文字列は Parameter Store（SecureString）に本人が入れる。CDK もコードも値を持たない
 * - NAT ゲートウェイは作らない（それだけで月7,000円ほどかかるため）。Lambda は VPC の外で動かす
 * - 予算のアラート：月の見込みが budgetUsd を超えそうなら、メールで知らせる
 * - 夜の処理（EventBridge Scheduler → Step Functions）は次の段階で足す
 */
import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import type { Construct } from "constructs";

export type MeguriStackProps = StackProps & {
  /** 予算のアラートを送るメールアドレス（コードに書かず、デプロイのときに -c budgetEmail=... で渡す） */
  budgetEmail?: string;
  budgetUsd: number;
  /** DB の接続文字列を入れた Parameter Store の名前 */
  databaseUrlParam: string;
};

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export class MeguriStack extends Stack {
  constructor(scope: Construct, id: string, props: MeguriStackProps) {
    super(scope, id, props);

    // ---- API（Hono on Lambda）----
    const api = new nodejs.NodejsFunction(this, "Api", {
      entry: path("../../api/src/lambda.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64, // ARM のほうが安い
      memorySize: 512,
      timeout: Duration.seconds(15),
      environment: {
        DATABASE_URL_PARAM: props.databaseUrlParam,
        CHECKIN_RADIUS_M: "50",
        PG_POOL_MAX: "1",
        NODE_OPTIONS: "--enable-source-maps",
      },
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: "node22",
        sourceMap: true,
        // Lambda の Node には AWS SDK v3 が入っているので、まとめない
        externalModules: ["@aws-sdk/*"],
        // ESM で require を使うライブラリ（pg）のための決まり文句
        banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      logGroup: new logs.LogGroup(this, "ApiLogs", { retention: logs.RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY }),
    });
    api.addToRolePolicy(new iam.PolicyStatement({
      actions: ["ssm:GetParameter"],
      resources: [`arn:aws:ssm:${this.region}:${this.account}:parameter${props.databaseUrlParam}`],
    }));
    // SecureString の復号に使う、AWS 管理の鍵
    api.addToRolePolicy(new iam.PolicyStatement({
      actions: ["kms:Decrypt"],
      resources: ["*"],
      conditions: { StringEquals: { "kms:ViaService": `ssm.${this.region}.amazonaws.com` } },
    }));
    const apiUrl = api.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.AWS_IAM });

    // ---- 画面（S3 ＋ CloudFront）----
    const site = new s3.Bucket(this, "Site", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, // S3 は直接公開しない。CloudFront だけが読める
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const distribution = new cloudfront.Distribution(this, "Cdn", {
      defaultRootObject: "index.html",
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // 日本を含む地域だけ（安い）
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(site),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        // 安全の見出し（HSTS・フレームの禁止・内容の型の固定など）。AWS が用意した既定の一式
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      additionalBehaviors: {
        "/api/*": {
          // CloudFront から Lambda の URL を、署名つき（OAC）で呼ぶ。URL を直接たたいても動かない
          origin: origins.FunctionUrlOrigin.withOriginAccessControl(apiUrl),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        },
      },
    });

    new s3deploy.BucketDeployment(this, "DeploySite", {
      sources: [s3deploy.Source.asset(path("../../web/dist"))],
      destinationBucket: site,
      distribution,
      distributionPaths: ["/*"],
      memoryLimit: 512,
    });

    // ---- 予算のアラート ----
    if (props.budgetEmail) {
      new budgets.CfnBudget(this, "MonthlyBudget", {
        budget: {
          budgetName: "meguri-monthly",
          budgetType: "COST",
          timeUnit: "MONTHLY",
          budgetLimit: { amount: props.budgetUsd, unit: "USD" },
        },
        notificationsWithSubscribers: [
          // 実際の金額が 80% を超えたとき
          { notification: { notificationType: "ACTUAL", comparisonOperator: "GREATER_THAN", threshold: 80, thresholdType: "PERCENTAGE" },
            subscribers: [{ subscriptionType: "EMAIL", address: props.budgetEmail }] },
          // 月末の見込みが 100% を超えそうなとき
          { notification: { notificationType: "FORECASTED", comparisonOperator: "GREATER_THAN", threshold: 100, thresholdType: "PERCENTAGE" },
            subscribers: [{ subscriptionType: "EMAIL", address: props.budgetEmail }] },
        ],
      });
    }

    new CfnOutput(this, "SiteUrl", { value: `https://${distribution.distributionDomainName}` });
    new CfnOutput(this, "DatabaseUrlParam", { value: props.databaseUrlParam });
  }
}
