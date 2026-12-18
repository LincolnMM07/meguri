// AWS 用：同じ Hono の app を Lambda で包む（infra/ の CDK から使う）
// DB の接続文字列はコードにも環境変数にも直接置かず、Parameter Store（暗号化）から起動時に1回だけ読む
import { handle } from "hono/aws-lambda";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { createApp } from "./app.js";
import { createPool } from "./db.js";

const paramName = process.env.DATABASE_URL_PARAM;
if (paramName && !process.env.DATABASE_URL) {
  const out = await new SSMClient({}).send(new GetParameterCommand({ Name: paramName, WithDecryption: true }));
  process.env.DATABASE_URL = out.Parameter?.Value;
}
const app = createApp(createPool(), { checkinRadiusM: Number(process.env.CHECKIN_RADIUS_M ?? 50) });
export const handler = handle(app);
