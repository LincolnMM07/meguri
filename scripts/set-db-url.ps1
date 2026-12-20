# Supabase の接続文字列を、AWS の Parameter Store（暗号化）に入れる。本人が自分の PowerShell で1回だけ実行する。
# パスワードは画面に出さずに聞き、記号が入っていても使えるように変換（パーセントエンコード）してから入れる。
# 接続先：Supabase の共有プーラー（IPv4）、トランザクションモード（6543 番）。Lambda のような短い接続向け。
# Supabase のプロジェクトの記号（ダッシュボードの URL の https://supabase.com/dashboard/project/<この部分>）
param([Parameter(Mandatory = $true)][string]$ProjectRef)
$ErrorActionPreference = "Stop"
$ref = $ProjectRef
$poolerHost = "aws-1-ap-northeast-1.pooler.supabase.com"
$aws = Join-Path $env:LOCALAPPDATA "Programs\Amazon\AWSCLIV2\aws.exe"
if (-not (Test-Path $aws)) { $aws = "aws" }

$secure = Read-Host "Supabase のデータベースのパスワード" -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$url = "postgresql://postgres.${ref}:$([Uri]::EscapeDataString($plain))@${poolerHost}:6543/postgres"

# 値はコマンドの引数に直接書かず、一時ファイル経由で渡す（他のプロセスから引数が見えないように）
$tmp = New-TemporaryFile
try {
  [IO.File]::WriteAllText($tmp, $url)
  & $aws ssm put-parameter --profile meguri --name /meguri/database-url --type SecureString --overwrite --value "file://$tmp" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Parameter Store に入れられませんでした（aws login --profile meguri をやり直してから、もう一度）" }
  Write-Host "入れました：/meguri/database-url（値は表示しません）"
} finally {
  Remove-Item $tmp -Force
  $plain = $null; $url = $null
}
