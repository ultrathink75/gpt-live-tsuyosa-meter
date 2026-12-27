# エージェントへの指示

ツヨサ計（`gpt-live-tsuyosa-meter`）は、GPT-Live-1.2 と Cloudflare Workers で、映像に映った相手の「戦闘力」を測って重ねて表示する Web アプリです。宴会の雰囲気を測る「酔っ払い度」にも切り替えられます（[docs/tipsy.md](docs/tipsy.md)）。全体の説明は [docs/README.md](docs/README.md)、実機での確かめ方と調整する場所は [docs/testing.md](docs/testing.md) にあります。

## 持ち主との約束

- 返答、コメント、画面の文字、コミットの説明は、すべて日本語で書く。
- コマンドは bash で書く。Windows でも、Git に入っている bash を使う。Python が要るときは `uv` を使う。
- Worker は Cloudflare Access で守る。合言葉（ACCESS_TOKEN など）による保護は足さない。
- 図を Mermaid の ER 図で書くときは、エンティティ名と項目名を英語にし、日本語の説明は引用符の中に書く。
- 次は、持ち主か、持ち主のアカウントにしかできない。手順を示して頼み、代わりに進めない: ログイン、OpenAI と Access の画面での設定、料金のかかる確認、公開。

## コマンド

`worker` フォルダで実行する。

```bash
npm ci
npm run typecheck      # 型の確認
npm test               # 計測の規則、追跡、Worker（実物の workerd・D1・R2）
npm run test:browser   # Chrome での通し試験
npm run check          # 上の 3 つをまとめて
npm run dev            # 手元で画面を見る。会話は試せない
npm run doctor         # 設定の抜けを調べる。URL を付けると、保護も確かめる
npm run deploy         # デプロイ
npm run tail           # 記録を見る
npm run characters     # data/*.csv から一覧を作り直す
npm run types          # wrangler.jsonc を変えたあと、型を作り直す
```

1 つだけ試すとき: `node --test --test-name-pattern="札で出す" tests/browser.mjs`
Chrome がないとき: `TSUYOSA_CHANNEL=msedge` を付けると、Edge で試せる。

## 置き場所

```text
public/shared/   戦闘力と酔っ払い度の式、観察の形、キャラクター、表示の文字（ブラウザと Worker の両方が読む）
public/js/       画面。変換なしの ES モジュール
public/css/      見た目
worker/src/      Worker（TypeScript）
worker/tests/    試験
data/            キャラクターの一覧（CSV）
scripts/         部品の用意、一覧の作成、点検、追跡の評価
docs/            説明、仕組み、追跡、見た目の決まり、確かめ方
```

## 書き方

- ブラウザ側は、フレームワークもビルドもなしの JavaScript。型は JSDoc で添える。
- 既存のコードと同じ密度で書く。短い処理は 1 行にまとめ、理由が要るところにだけコメントを付ける。
- 計測の規則は `public/shared/` に置き、画面と Worker で別々に書かない。
- メーターは `public/js/hud.js` だけで描く。画面・写真・録画が同じものを使う。
- 動きを変えたら、先に試験を直すか足す。見た目を変えたら、画面を撮って確かめる。

## 変えてはいけないこと

- **戦闘力を AI に決めさせない**。AI は見えたことだけを答え、数値は `power.js` と一覧表が決める。
- **国籍・人種を見た目から推定しない**。`declared_source` が `voice` か `screen_text` のときだけ出す。
- **実在の人の名前、体型、体重、健康状態、容姿の評価を出さない**。`observation.js` の `isPrivateTrait` で止めている。
- **作中の計器の見た目や、キャラクターの絵を入れない**（[docs/design.md](docs/design.md)）。
- **ID を公開しない**。`wrangler.local.jsonc` はコミットしない。
- **ログに、画像・発言・メールアドレスを書かない**。

## つまずきやすいところ

- `wrangler.jsonc` は公開用のひな形。実際に使うのは `wrangler.local.jsonc`。
- `public/vendor/` と `public/fonts/` は `npm run vendor` が作る。直接書き換えない。`dev`、`deploy`、`test:browser` の前に自動で実行される。
- CSP で、外部の読み込み、インラインのスクリプトとスタイルを禁じている。変えるときは `public/_headers` を直し、`test:browser` を通す。
- Chrome の擬似カメラは、絵柄が 0.6 秒ごとに切り替わるので、追跡の試験には使えない。試験では自分で描いた映像を使っている。
- `npm run dev` では、Access と OpenAI のバインディングが使えず、`/api/` は 503 になる。
- Worker を削除して作り直すと Worker ID が変わり、OpenAI のマッピングも直すことになる。
- 1 回に GPT-Live へ送れる文は 500 トークンまで。`board.summary()` に項目を足すときは長さに気を付ける。
- OpenAI と Cloudflare の仕様は変わりやすい。直す前に、公式の文書で今の形を確かめる。
