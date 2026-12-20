# AWS の準備（本人が行う手順）

AWS アカウントの作成と、クレジットカード・パスワード・確認コードの入力は、**本人が行います**。Claude はカード番号やパスワードを扱いません。
登録が終わったら、Claude がコードで AWS に部品を作ります（CDK）。

## 0. 先に決めること：無料プランか有料プランか
2025年7月15日以降に作るアカウントは、登録のときにどちらかを選びます。

| | 無料プラン | 有料プラン |
|---|---|---|
| クレジット | 100ドル＋（AWS の操作をこなすと）最大100ドル | 同じ |
| 料金がかかるか | **かからない**（クレジットを超えると止まる） | クレジットを使い切ると、使った分だけかかる |
| 期間 | **6か月**で終わる。その前に有料プランにしないと、アカウントが閉じられ、90日後にデータが消える | 期限なし |
| 使えるサービス | 一部のサービス（クレジットを速く使うもの）は使えない | すべて |
| 有料プランに変えたら | 6か月以内に変えれば、クレジットはそのまま残る | — |

**決定（2026-12-18）：無料プランで登録した。無料プランの期限は 2027-06-18。** 6か月以内（登録日から数えて）に、続けるかを決めて有料プランに変える。

**理由：** Meguri で使うもの（Lambda、S3、CloudFront、Cognito、EventBridge、Step Functions）は、ずっと無料の枠で動く見込みです。無料プランなら、間違えても請求が来ません。面接のあとも動かし続けるなら、6か月以内に有料プランに変えます（クレジットは残ります）。

※ Bedrock（AI）が無料プランで使えるかは、公式の情報では確認できていません。AIは Gemini から始めるので、今は困りません。

## 1. アカウントを作る（10〜15分）
1. https://aws.amazon.com/jp/ の「無料で始める」から登録する
2. メールアドレス、アカウント名（例：`meguri`）、**ルートユーザーのパスワード**を入れる
3. 無料プラン／有料プランを選ぶ（上のおすすめ参照）
4. 連絡先、**クレジットカード**、電話番号の確認（SMSか音声のコード）
5. サポートプランは「ベーシック（無料）」

## このアカウントの形（2026-12-18 に確認）
登録すると **「新しい AWS 体験」**（Sign up for AWS (new)）になりました。昔の手順とは違うところがあります。
- ログインは **Google アカウント**（AWS Builder ID）。IAM のルートユーザーやアクセスキーは使わない
- 中身は **プロジェクト**「New Project」（アカウント ID は12けたの番号、リージョン **東京 ap-northeast-1**）。管理画面は AWS 設定（https://settings.aws.com）
- **IAM Identity Center は使えない**（この体験では対象外）。PC からは `aws login` でブラウザからログインする
- IAM の「セキュリティ認証情報」ページは「高度な機能を有効にしてください」と出て使えない。高度な機能は有料プランが前提なので、**押さない**
- Meguri で使うもの（Lambda、S3、CloudFront、Cognito、EventBridge、Step Functions、Systems Manager、CloudFormation、ECR、Budgets、Bedrock）は、すべて無料プランの対象（[対応サービス一覧](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html)）。Lambda@Edge は使えない

## 2. MFA（2段階認証）を付ける ✅ 2026-12-18 済み
AWS 設定 → 右上のプロフィール →「セキュリティとサインインの管理」→「デバイス登録」。
復旧用メールも登録済み。Google アカウント側の2段階認証もオンにしておくと安全。

## 3. （不要）ふだん使うユーザーを作る
新しい AWS 体験では IAM Identity Center が使えないので、この手順はありません。ふだんも Google アカウントでログインします。

## 4. PC から AWS を使えるようにする（5分）
1. AWS CLI を入れる（PowerShell で）：`winget install -e --id Amazon.AWSCLI` → PowerShell を開き直す。`aws login` にはバージョン 2.32.0 以上が必要
2. `aws login --profile meguri` を実行する
   - ブラウザが開くので、Google でログインして、プロジェクト「New Project」を選ぶ
   - リージョンを聞かれたら `ap-northeast-1`
3. 確認：`aws sts get-caller-identity --profile meguri` で、自分のアカウント ID（12けたの番号）が出れば完了
4. ログインは **12時間** で切れる。切れたら `aws login --profile meguri` をもう一度。90日たつと、ブラウザでの許可からやり直し

ここまで終わったら、Claude に「AWS の準備ができた」と伝えてください。**アクセスキーやパスワードは、Claude に送らないでください**（ブラウザでのログインだけで足ります）。

## 現在の状態（2026-12-18）
- AWS CLI 2.44.3 を入れて、`aws login --profile meguri` で接続済み
- `cdk bootstrap` 済み。スタック `Meguri` をデプロイ済み：https://d3q2pdl2rn8h1g.cloudfront.net
- 地図・スポット・API すべて動く（DB は Supabase の `meguri`、東京、無料プラン、Data API オフ、全テーブル RLS オン）
- DB の接続文字列は `scripts/set-db-url.ps1` で本人が入れた（共有プーラー、6543 番、SSL は Supabase のルート証明書で確認）
- 本番 DB に向けてコマンドを流すとき：`powershell -ExecutionPolicy Bypass -File scripts\with-prod-db.ps1 npm run load --workspace=ingest`
- 2026-12-19：京都府全体（604か所）を本番に入れて公開した。入れ込みは4秒、公開は約1分半
- 公開のしかた（PowerShell から `npm run cdk:deploy -- ...` を呼ぶと、後ろの指示が正しく渡らないことがあった）：
  `MEGURI_BUDGET_EMAIL=<予算の通知先のメール> bash scripts/deploy.sh --deploy`（`--deploy` なしなら、本番との差を見るだけ）。
  手で出すときは、`npm run build -w web` のあと、`infra` フォルダで `npx cdk deploy --profile meguri --require-approval never -c budgetEmail=<予算の通知先のメール>`
  - **`-c budgetEmail=...` を必ず付ける**。予算のアラート（meguri-monthly）は、メールを渡したときだけ作られる。付けずに公開すると、予算が消える（2026-12-21 に `cdk diff` で見つけた）。今は、付けないと `cdk` が止まる（予算なしで試すときだけ `-c allowNoBudget=true`）
  - メールはコードに書かない（公開するリポジトリに載せないため）。通知先は `aws budgets describe-subscribers-for-notification` で確かめられる
  - 公開の前に、同じ指示で `npx cdk diff` を流し、予算に `destroy` が出ていないことを確かめる
- **Supabase の無料プランは、7日間アクセスがないと一時停止する**。面接の前に一度開いておく
- 予算のアラート：meguri-monthly（月3ドル。実際の額が 80% をこえたときと、見込みが 100% をこえそうなときにメール）。公開のたびに `-c budgetEmail=...` で作り直される

## 5. Claude がやること（登録のあと）
- `cdk bootstrap`（CDK が使う置き場所を、アカウントに1回だけ作る）
- 予算のアラート（月3ドル＝約500円を超えそうなら、メールで知らせる）を CDK で作る
- 画面（S3＋CloudFront）と API（Lambda）を作って公開する
- どれも、実行する前に何を作るかを伝えて、確認してから行います

## 6. あとで必要になるもの（今はまだ不要）
- **Supabase のアカウント**（DB）：https://supabase.com で GitHub かメールで登録。プロジェクトの地域は「Northeast Asia (Tokyo)」。DB のパスワードは本人が決めて控えておく
- DB の接続文字列を AWS に入れる（Supabase を作ったあと、**本人が** PowerShell で実行。パスワードが入るので Claude には渡さない）：
  `aws ssm put-parameter --profile meguri --name /meguri/database-url --type SecureString --value "<Supabase の接続文字列>"`
- Gemini の API キー：すでにあるものを使う

## 参考
- AWS 無料利用枠 FAQ：https://aws.amazon.com/jp/free/free-tier-faqs/
- AWS 無料利用枠の条件：https://aws.amazon.com/free/terms
