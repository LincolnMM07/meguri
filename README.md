# Meguri（めぐり）

京都府を歩いて回る、スタンプラリーの地図アプリです。テーマ（神社・お寺・歴史など）と使える時間から、回るルートを3案作ります。スポットでは、その場所の歴史の事実を日本語と英語で読めます。スポットに近づくと、スタンプを押せます。

**情報の正しさを、仕組みで守ります。** 確認する人がいない前提で作っています。
- 事実は、公開データ（Wikidata）から出典つきで取り、自分の倉庫（PostGIS）に保管します。
- 解説は、倉庫の事実を決まった形の文にはめて作ります（AIは使いません）。
- 不確かなものは出しません。年に諸説あれば「諸説あり」とし、英語名が確かでない項目は英語の文に入れません。

## 今の段階（2026-12-17）：自分のPCで動く形
| 部分 | 今 | AWS に出すとき（予定） |
|---|---|---|
| 地図・スポット・解説 | `web/public/data/` の区画ごとの JSON（見ている範囲だけ読む）を Vite が配る | PMTiles と JSON を S3 に置き、CloudFront で配る |
| 検索・ルート・チェックイン | Hono を Node で動かす（`api/src/server.ts`） | 同じ Hono を Lambda で動かす（`api/src/lambda.ts`） |
| 倉庫 | Docker の PostGIS | Supabase（無料プラン）の PostGIS |
| 仕入れ | PCで `npm run ingest` | EventBridge → Step Functions → Lambda（夜に、変わったものだけ） |
| ログイン | なし（端末ごとの ID でスタンプを記録） | Cognito |

## 動かし方
必要なもの：Node.js 24、Docker Desktop

```powershell
npm install
npm run db:up          # PostGIS を起動（最初は倉庫の表も作られる）
npm run ingest         # 仕入れ（OSM・Wikidata・Wikipedia）→ 倉庫 → 配るファイル（data/）
npm run dev:api        # API  http://localhost:8787/api/health
npm run dev:web        # 画面 http://localhost:5173
```

- 仕入れたものは `ingest/cache/` に保存されます。もう一度流しても、外には取りに行きません。取り直すときは `npm run fetch -w ingest -- --refresh` を使います。
- PCには GPS がないので、画面の「🧪 テスト用」を押してから地図をタップすると、その場所を現在地にできます。

テスト：`npm test -w api`（ルート計算のテスト）、`npm run typecheck`

## AWS に出す（アカウント作成後）
本人の作業（アカウント作成、ログイン設定）は [docs/AWS準備.md](docs/AWS準備.md) にまとめてあります。
```powershell
npm run cdk:synth                                   # 作る部品の一覧を手元で確認（アカウント不要）
npx -w infra cdk bootstrap --profile meguri         # 最初に1回だけ
npm run cdk:deploy -- --profile meguri -c budgetEmail=<通知先メール>
```
- 作るもの：CloudFront ＋ S3（画面）、Lambda（API、Function URL を CloudFront から署名つきで呼ぶ）、予算のアラート（月3ドル）
- DB の接続文字列は、本人が Parameter Store の `/meguri/database-url`（SecureString）に入れる。コードには書かない
- NAT ゲートウェイは作らない（Lambda は VPC の外）

## フォルダ
```
db/schema.sql      倉庫の表（出典・スポット・事実・解説・スタンプ・報告）
ingest/            仕入れ（fetch.ts）と、倉庫に入れて配るファイルを作る処理（load.ts）、型にはめた文（templates.ts）
api/               Hono の API。ルート3案の計算は route.ts（AIなし）。lambda.ts が AWS 用の入口
infra/             AWS CDK（CloudFront・S3・Lambda・予算のアラート）
docs/              本人が行う手順（AWS の準備など）
web/               MapLibre の画面（日英切り替え）
```

## API
| | 中身 |
|---|---|
| `GET /api/search?q=` / `?lat=&lon=&radius=` | 名前（日英）で探す／近くを探す（`ST_DWithin`） |
| `POST /api/routes` | ルート3案（王道・穴場・ゆったり）。テーマはキーワードで判定し、AIには渡さない |
| `POST /api/checkin` | スポットから半径 `CHECKIN_RADIUS_M`（仮に50m）以内ならスタンプを押す |
| `GET /api/stamps?deviceId=` | 集めたスタンプ |
| `POST /api/reports` | 間違いの報告。その解説をすぐ非表示にする |
| `GET /api/hidden` | 非表示の解説の一覧（配るファイルは夜にしか更新されないため） |

## ルート3案の作り方（AIなし）
1. 歩いて行ける範囲の候補を倉庫から取る（テーマに合う種類だけ）
2. 「点数 ÷ 増える時間」が一番よいスポットを、一番よい位置に差し込む。時間がなくなるまで繰り返す（オリエンテーリング問題の簡単な解き方）
3. 2-opt で順番を整える
4. 全部のスポットに建てられた年があり、時代順に回っても時間が15%以内しか増えなければ、時代順にする
- 王道：人気を重視／穴場：人気の低いものを重視し、王道と同じスポットは使わない／ゆったり：滞在を長めにし、3時間以上なら30分の休憩を入れる

## 出典とライセンス
- 地図：OpenFreeMap（© OpenMapTiles、© OpenStreetMap contributors）
- 事実：Wikidata（CC0）
- スポットの記事：Wikipedia（CC BY-SA 4.0）。各スポットに記事へのリンクを表示
- スポットの位置：OpenStreetMap（ODbL）

## まだできていないこと・分かっている弱点
- **歩く時間は目安**：直線距離×1.3÷歩く速さで出している。坂や山道（例：花山天文台）は実際より短く出る。OpenRouteService か pgRouting に差し替える予定（`WalkTime` を替えるだけ）
- **地図の線は直線**：道に沿った線ではない。道順は Google マップへのリンクで渡している
- **チェックインは端末の位置をそのまま信じる**：位置を偽ればスタンプを押せる。本番ではログインと回数の制限を入れる
- **「間違いを報告」はだれでも何度でも呼べる**：確認する人がいないので、報告されたらすぐ隠す（安全な側）。本番では回数の制限を入れる
- **ログインなし**：スタンプは端末ごとの ID で記録している。ブラウザのデータを消すと消える
- **範囲は京都府だけ**（`ingest/src/area.ts`。都道府県を足せば広がる）。作品の舞台は、公式ページで確かめられたものだけ（`ingest/data/works.json`）
- AIの書き直し（②）、ルートの物語のAI、食事・休憩の場所、時間帯の演出、ボーナススタンプ、「続きは明日」は未実装
- PWA は manifest だけ。オフラインで動く仕組み（service worker）はまだない
