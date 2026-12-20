#!/usr/bin/env bash
# めぐりを本番に公開する（bash）。予算のお知らせが消えないように、確かめてから出す。
#
# 使い方（このリポジトリのいちばん上のフォルダーで）：
#   MEGURI_BUDGET_EMAIL=<予算の通知先のメール> bash scripts/deploy.sh           # 画面を作って、本番との差を見るだけ（公開しない）
#   MEGURI_BUDGET_EMAIL=<予算の通知先のメール> bash scripts/deploy.sh --deploy  # 差を見て、問題がなければ公開する
#
# 止まるとき：
#   - 通知先のメールがない（渡さないと、予算のお知らせが消えるため）
#   - 本番との差に、予算を消す（destroy）が出ている
#   - AWS にログインしていない（aws login --profile meguri）
set -euo pipefail

cd "$(dirname "$0")/.."
PROFILE="${MEGURI_AWS_PROFILE:-meguri}"
EMAIL="${MEGURI_BUDGET_EMAIL:-}"
DO_DEPLOY=0
[ "${1:-}" = "--deploy" ] && DO_DEPLOY=1

if [ -z "$EMAIL" ]; then
  echo "止めました：MEGURI_BUDGET_EMAIL（予算の通知先のメール）がありません。渡さずに公開すると、予算のお知らせが消えます。" >&2
  exit 1
fi

echo "== 画面を作る"
npm run build -w web

echo "== 本番との差を見る"
DIFF="$(cd infra && npx cdk diff --profile "$PROFILE" -c budgetEmail="$EMAIL" 2>&1)" || { echo "$DIFF" >&2; echo "止めました：差を見られませんでした（AWS のログインを確かめてください）。" >&2; exit 1; }
echo "$DIFF" | sed -n '/^Stack/,$p'

if echo "$DIFF" | grep -E "AWS::Budgets::Budget" | grep -qi "destroy"; then
  echo "止めました：本番の予算が消える差が出ています。公開しません。" >&2
  exit 1
fi

if [ "$DO_DEPLOY" -ne 1 ]; then
  echo "差を見ただけです。公開するときは --deploy を付けてください。"
  exit 0
fi

echo "== 公開する"
(cd infra && npx cdk deploy --profile "$PROFILE" --require-approval never -c budgetEmail="$EMAIL")

echo "== 公開したあとの確かめ"
SITE="https://d3q2pdl2rn8h1g.cloudfront.net"
curl -s -o /dev/null -w "サイト %{http_code}\n" "$SITE/"
curl -s -o /dev/null -w "サーバー %{http_code}\n" "$SITE/api/health"
aws budgets describe-budgets --profile "$PROFILE" --region us-east-1 \
  --account-id "$(aws sts get-caller-identity --profile "$PROFILE" --query Account --output text)" \
  --query "Budgets[?BudgetName=='meguri-monthly'].[BudgetName,BudgetLimit.Amount]" --output text
