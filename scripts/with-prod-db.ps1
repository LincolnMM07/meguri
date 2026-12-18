# 本番の DB（Supabase）に向けて、npm のコマンドを1回だけ実行する。
# 接続文字列は Parameter Store から読み、このプロセスの中だけで使う（画面にもファイルにも出さない）。
# 使い方：  pwsh scripts/with-prod-db.ps1 npm run schema -w ingest
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Command)
$ErrorActionPreference = "Stop"
$aws = Join-Path $env:LOCALAPPDATA "Programs\Amazon\AWSCLIV2\aws.exe"
if (-not (Test-Path $aws)) { $aws = "aws" }
$url = & $aws ssm get-parameter --profile meguri --name /meguri/database-url --with-decryption --query Parameter.Value --output text
if ($LASTEXITCODE -ne 0 -or -not $url) { throw "Parameter Store から接続文字列を読めませんでした（aws login --profile meguri が切れていないか確認）" }
$env:DATABASE_URL = $url
try { & $Command[0] $Command[1..($Command.Length - 1)] } finally { Remove-Item Env:DATABASE_URL }
exit $LASTEXITCODE
