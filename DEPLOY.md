# デプロイの手順

ツヨサ計を自分の Cloudflare アカウントに設置し、スマホや PC からログインして使えるようにします。コマンドはすべて bash で、`worker` フォルダから実行します（Windows では Git に入っている bash を使えます）。

ログインが必要な画面の操作には **〔本人〕**、コマンドだけで済む作業には **〔エージェント〕** と書いています。コーディングエージェントに任せるときの分担の目安です。

| 手順 | 作業 | 分かる値 |
|---|---|---|
| [1](#1-準備と設定ファイル) | 道具を入れ、自分用の設定ファイルを作る | Cloudflare の Account ID |
| [2](#2-d1-と-r2-を作る) | 記録（D1）と画像の置き場（R2）を作る | `database_id` |
| [3](#3-1-回目のデプロイと-cloudflare-access) | 1 回目のデプロイをし、Cloudflare Access で保護する | 公開 URL、チームのドメイン、AUD タグ |
| [4](#4-openai-に-worker-を登録する) | OpenAI に、この Worker を登録する | Worker ID、OpenAI の 2 つの ID |
| [5](#5-2-回目のデプロイ) | 2 回目のデプロイをする | — |
| [6](#6-確かめる) | 保護と接続を確かめる | — |
| [7](#7-高精度の追跡のモデルを置く任意) | 高精度の追跡のモデルを R2 に置く（任意） | — |

ベースにした [gpt-live-video-sample](https://github.com/ultrathink75/gpt-live-video-sample) を設置した人は、OpenAI の Workload Identity Provider と、Access のチームのドメインをそのまま使えます。新しく要るのは、この Worker 用のマッピングと、Access の AUD タグです。

> [!IMPORTANT]
> `wrangler.local.jsonc` に入れる ID は、パスワードではありませんが、公開の場所には書かないでください。このファイルは `.gitignore` に入っています。

## 1. 準備と設定ファイル

〔エージェント〕 Node.js 22.18 以上が必要です。

```bash
cd worker
node -v
npm ci
npm run check          # 型の確認と自動テスト。Chrome が必要。2 分ほど
cp -n wrangler.jsonc wrangler.local.jsonc
```

以後、書き換えるのは `wrangler.local.jsonc` だけです。`cp -n` は、すでにあるファイルを上書きしません。

〔本人〕 Cloudflare にログインします。ブラウザが開くので、使うアカウントを選んで許可します。

```bash
npx wrangler login
npx wrangler whoami    # Account ID（32 文字）を控える
```

アカウントが複数あるときは、取り違えないように固定しておきます。

```bash
export CLOUDFLARE_ACCOUNT_ID="<Account ID>"
```

Worker の名前は `gpt-live-tsuyosa-meter` で、公開 URL の一部になります。同じ名前の Worker がすでにあれば、上書きしないよう、先に `wrangler.local.jsonc` の `name` を変えてください。

## 2. D1 と R2 を作る

D1 には利用時間と撮影の記録、R2 には撮影した画像が入ります。

〔本人〕 R2 を初めて使うアカウントでは、先にダッシュボードの **Storage & databases → R2 → Overview** で、利用開始の手続きをします。毎月の無料枠があり、超えた分だけ料金がかかります（[公式の説明](https://developers.cloudflare.com/r2/get-started/)）。すでに R2 を使っていれば要りません。

〔エージェント〕 次の 2 つを実行します。

```bash
npx wrangler d1 create gpt-live-tsuyosa-meter --update-config=false -c wrangler.local.jsonc
npx wrangler r2 bucket create gpt-live-tsuyosa-meter --update-config=false -c wrangler.local.jsonc
```

1 行目の出力にある `database_id` を、`wrangler.local.jsonc` の `d1_databases` に入れます。表は Worker が最初に使うときに自動で作るので、SQL の実行は要りません。

R2 を使わない場合は、`r2_buckets` のブロックをコメントアウトします。撮影した画像は、撮った端末の中だけに残ります。D1 は必ず要ります。

バケットは公開しないでください。画像は、ログインした本人にだけ Worker が渡します。

## 3. 1 回目のデプロイと Cloudflare Access

### 3-1. OpenAI の設定を外してデプロイする

〔エージェント〕 OpenAI に登録する Worker ID は、最初のデプロイで決まります。そのため 1 回目だけ、`wrangler.local.jsonc` の `federated_credentials` を、`[` から `],` まで各行の先頭に `//` を付けて外します。

```bash
npm run deploy
```

表示された公開 URL（`https://gpt-live-tsuyosa-meter.<サブドメイン>.workers.dev`）を控えます。この時点では画面だけが見え、`/api/` は 503 を返します。

### 3-2. 自分だけが開けるようにする

〔本人〕 [Cloudflare のダッシュボード](https://dash.cloudflare.com/?to=/:account/workers-and-pages)で操作します。

1. **Workers & Pages** で `gpt-live-tsuyosa-meter` を開きます。
2. **Access → Protect this Worker behind Access** を選び、範囲を **All traffic** にして **Apply Access** を押します。**Previews only** では、ふだんの URL を守れません。
3. **Zero Trust → Access controls → Applications** で、この Worker のアプリを開きます。ポリシーが **Allow** で、**Include → Emails** に自分のメールアドレスだけが入っていることを確かめます。**Bypass** や、ほかの人を通すルールが残っていれば外します。
4. 同じアプリの **Edit → Additional settings** にある **Application Audience (AUD) Tag** を控えます。

`wrangler.local.jsonc` の `vars` に、次の 2 つを入れます。

| 設定名 | 値 |
|---|---|
| `ACCESS_TEAM_DOMAIN` | `<チーム名>.cloudflareaccess.com`。`https://` は付けません |
| `ACCESS_AUD` | 控えた AUD タグ（64 文字） |

公式の説明: [Worker を Access で保護する](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

## 4. OpenAI に Worker を登録する

API キーは使いません。Cloudflare が Worker の身元を示す短い期限のトークンを出し、OpenAI が登録内容と照らして許可します。

### 4-1. Worker ID を調べる

〔本人〕 `cf` は `wrangler` とは別の公式コマンドで、ログインも別です。

```bash
npx cf auth login
npx cf workers get gpt-live-tsuyosa-meter
```

出てきた JSON の `id` が Worker ID です。`name` と取り違えないでください。Worker を削除して作り直すと、同じ名前でも変わります。

### 4-2. マッピングを足す

〔本人〕 [OpenAI の組織設定](https://platform.openai.com/settings/organization/security/workload-identity-provider)の **Security → Workload Identity Provider** を開きます。

Cloudflare の Provider がなければ登録します。ベースのアプリで登録済みなら、それを使います。

| 項目 | 値 |
|---|---|
| Issuer URL | `https://oidc.cloudflare.com/accounts/<Account ID>/federated` |
| Audience | `https://api.openai.com/v1` |

Provider の詳細画面で、この Worker 用のマッピングを 1 つ足します。

| 項目 | 値 |
|---|---|
| Key / Value（1 つ目） | `sub` = `worker:<Worker ID>` |
| Key / Value（2 つ目） | `execution` = `deployed` |
| Project | `gpt-live-1.2` と `gpt-6-luna` を使えるプロジェクト |
| Service account | この Worker 用に新しく作ったもの |
| Permissions | モデル一覧の読み取り（List models）、GPT-Live の接続作成、Responses API |

使いすぎに備えて、プロジェクトの月の予算も決めておくと安心です。

### 4-3. 2 つの値を写す

〔エージェント〕 `federated_credentials` のコメントを外し、値を入れます。

| 設定名 | 写すもの |
|---|---|
| `identity_provider_id` | Provider の一覧にある **Identity Provider ID** |
| `service_account_id` | **Edit mapping** の画面にある **Service account** 欄の値。名前や、マッピングの ID ではありません |

公式の説明: [Cloudflare の OpenAI バインディング](https://developers.cloudflare.com/workers/configuration/federated-credentials/openai/)

## 5. 2 回目のデプロイ

〔エージェント〕 値の抜けや書き間違いを先に確かめてから、デプロイします。

```bash
npm run doctor
npm run deploy
```

出力に `Issuer` と `Subject` が出たら、手順 4 で登録した値と同じか見比べてください。

## 6. 確かめる

〔エージェント〕 ログインしていない状態で開けないことを確かめます。

```bash
npm run doctor -- https://gpt-live-tsuyosa-meter.<サブドメイン>.workers.dev
```

〔本人〕 ブラウザで公開 URL を開き、ログインします。

1. **設定** を開き、いちばん下の **接続を確かめる** を押します。料金はかかりません。「GPT-Live-1.2 使えます、gpt-6-luna 使えます、D1 使えます、R2 使えます」と出れば成功です。
2. **この端末を調べる** を押し、調べた結果に大きな問題がないか見ます。
3. 開始画面に戻り、**計測をはじめる** を押します。ここから GPT-Live の料金（映像つきで 1 分 $0.07）がかかります。

実機で見るところは [docs/testing.md](docs/testing.md#実機で確かめること) にまとめています。

## 7. 高精度の追跡のモデルを置く（任意）

〔エージェント〕 メーターが相手を追いかける方法は 2 つあります。何も置かなくても、どの端末でも動く標準の方法で追いかけます。Google の MediaPipe MaskTracker のモデル（約 37MB）を R2 に置くと、WebGPU を使える Chrome では高精度の方法になります。

```bash
npm run model              # 取得し、内容を確かめて R2 に置く
npm run model -- --light   # 軽いモデル。スマホで重いとき
```

まず標準の方法で実機を確かめてから置き、設定の「メーターの追いかけ方」で切り替えて見比べるのがおすすめです。仕組みと実測値は [docs/tracking.md](docs/tracking.md) にあります。

## うまくいかないとき

設定画面の「接続を確かめる」に出る説明と、`npm run tail` の記録で原因が分かります。画面に「照会番号」が出たら、同じ番号が記録の `diagnosticId` にあります。

| 症状 | 確かめること |
|---|---|
| デプロイで `[code: 10077]` | `federated_credentials` に `<…>` が残っていないか |
| R2 の作成やデプロイで `10042` | R2 の利用開始の手続きが済んでいるか（手順 2） |
| ログインなしで画面が開く | Access の範囲が **All traffic** か（手順 3-2） |
| `/api/` が 503 で「Access の…」 | `ACCESS_TEAM_DOMAIN` と `ACCESS_AUD` を入れて、デプロイし直したか |
| `/api/` が 503 で「D1 の…」 | `d1_databases` の `database_id` が正しいか |
| ログインしているのに 401 | AUD タグとチームのドメインが合っているか。Access のアプリを作り直すと AUD タグが変わる |
| `openai_exchange_denied` | Issuer URL の末尾が `/federated` か。Audience、`sub`、`execution` が合っているか。同じサービスアカウントに当てはまるマッピングが 1 つだけか |
| `openai_config_invalid` | OpenAI の 2 つの ID を、表示どおりに写したか |
| 「権限が足りません」 | マッピングの Permissions を絞りすぎていないか |
| 「モデルかパスが見つかりません」 | マッピングの Project で `gpt-live-1.2` と `gpt-6-luna` を使えるか |
| 429 | アプリの 1 日の上限か、OpenAI の利用上限・残高 |
| `USE cf, THE CLOUDFLARE CLI` と出る | 道具の移行の案内。この手順では何もしなくてよい |

手元の `npm run dev` では、Access と OpenAI のバインディングを使えないため、会話は試せません。画面、体験モード（`?demo`）、`/lab.html` は動きます。

## 設置したあと

**1 日の上限を変える**　`wrangler.local.jsonc` の `vars` を書き換えて、`npm run deploy` します。`0` は上限なしです。

| 設定名 | 既定 | 内容 |
|---|---|---|
| `DAILY_MAX_MINUTES` | 60 | GPT-Live の合計時間（分）。1 以上なら、同時に使えるのは 1 つだけ |
| `DAILY_MAX_SESSIONS` | 30 | 計測を始めた回数 |
| `DAILY_MAX_SCANS` | 1000 | 画像を判定した回数 |
| `DAILY_MAX_CAPTURES` | 1000 | R2 に保存した写真の枚数 |
| `CAPTURE_RETENTION_DAYS` | 0 | 写真を残す日数。0 は自動で消さない |
| `SCAN_MODEL` | `gpt-6-luna` | 画像を判定するモデル |
| `TIMEZONE` | `Asia/Tokyo` | 1 日の区切り |

**新しい版に上げる**　`worker` フォルダで `npm ci`、`npm run check`、`npm run deploy` の順に実行します。設定ファイル（`wrangler.local.jsonc`）は、そのまま使えます。D1 の表に足りない列は、Worker が最初に使うときに足すので、SQL の実行は要りません。

**記録を見る**　`npm run tail`、またはダッシュボードの Observability で見られます。画像、発言、メールアドレスは記録しません。

**前の版に戻す**　`npx wrangler rollback -c wrangler.local.jsonc`

**片づける**　Worker、D1、R2、Access のアプリ、OpenAI のマッピングを、それぞれの画面で削除します。R2 の画像は、先に中身を空にしないとバケットを削除できません。
