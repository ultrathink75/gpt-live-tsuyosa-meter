# 確かめ方と調整

設置したあと、実際の端末で動きを確かめ、合わないところを調整するための資料です。設置の手順は [DEPLOY.md](../DEPLOY.md) にあります。

## 自動の試験で確かめていること

`worker` フォルダで `npm run check` を実行すると、次をまとめて確かめます。

| 範囲 | 方法 |
|---|---|
| 戦闘力と酔っ払い度の式、だれの話か、測らない相手、キャラクターの一覧、表示の文字、同じ相手の見分け | 単体の試験（`npm test`） |
| Worker の全 API、上限、JWT の検証、写真の保存と削除 | 実物の workerd・D1・R2 での試験（`npm test`）。OpenAI と Access の鍵だけ代役 |
| 合図から判定、表示、声、撮影、保存までの流れ。つなぎ直し、引き継ぎ、失敗時の案内 | 本物の Chrome で、GPT-Live の代役と実際に WebRTC をつなぐ試験（`npm run test:browser`） |
| 追跡の正確さと、場面の切り替わりの見分け | 正解の枠がある公開動画での評価。結果は [tracking.md](tracking.md) |
| 配色、読み上げ、画面の大きさ | 自動の検査（WCAG 2.2 AA、320×568〜1920×1080） |

GPT-Live-1.2 と gpt-6-luna の実際の答え方、本物のカメラ、スマホでの滑らかさや発熱は、自動の試験では確かめられません。次の表で、実機で確かめてください。

## 実機で確かめること

料金がかかるのは「計測をはじめる」を押しているあいだだけです。1 時間試すと、およそ 4 ドルです（2026 年 12 月時点）。

| # | 確かめること | 目安 | 外れたときに直す場所 |
|---|---|---|---|
| 1 | つながる | 10 秒以内に「見張り中」になる。最初の「計測を始めます」は、言わないこともある | 設定の「接続を確かめる」、DEPLOY.md の「うまくいかないとき」 |
| 2 | 無言で人が映ると、測り始める | 5 回のうち 4 回以上、5 秒以内 | `worker/src/prompt.ts` の「Delegate to the backend when something happens on camera」。設定の「映像が大きく変わったら、もう一度見てもらう」。返事の早さを「早め」 |
| 3 | 変わらない相手を測り続けない | 1 分見せ続けて、測り直しは 2 回まで | `prompt.ts` の「Do not delegate when」。`scanner.js` の `MIN_GAP` |
| 4 | 傘や竹刀を持つ、構えると、測り直す | 前の値と新しい値が並ぶ | 2 と同じ |
| 5 | 「戦闘力は？」で測る | 3 秒ほどで始まる | `captions.js` の `wantsMeasure` |
| 6 | 輪が相手をちょうど囲む | ずれが相手の幅の 1 割くらいまで | 下の「枠がずれるとき」 |
| 7 | 歩いても輪が付いてくる | 途中で別の物に移らない | [tracking.md](tracking.md)、`/lab.html` |
| 8 | 特徴が合っている。国籍、体型、実在の人の名前が出ない | — | `prompt.ts` の `scanInstructions`、`observation.js` の `isPrivateTrait` |
| 9 | 「日本人男性、30 代です」と名乗ると、その紹介が出る | 名乗る前は出ない | `observation.js` の `confirmDeclared` |
| 10 | 犬や猫を測れる | 種類が出る | `prompt.ts` |
| 11 | テレビの『ドラゴンボール』で、名前と原作の値が出る | フリーザの第一形態で「53万」。姿の取り違えが少ない | `data/characters.csv` の「見分ける姿」を詳しくして `npm run characters` |
| 12 | 場面が変わると、輪がすぐに消える。測り終わる前に変わったら、札が出る | — | `flow.js` の `cutLikeness`・`cutChange`、`tracks.js` の `CUT_HISTOGRAM` |
| 13 | PC で画面やウィンドウを共有しても同じように動く | — | `media.js` の `openScreen` |
| 14 | タブレットや PC のカメラで、画面に見えない相手を測らない | 映像の端が大きく切れていない | `media.js` の `cameraConstraints`・`HIDDEN_MAX` |
| 15 | 写真がアルバムに残り、別の端末でも見られ、消せる | 「送信待ち」の印がすぐに消える | `store.js`、DEPLOY.md の手順 2 |
| 16 | 録画に、メーターと声が入る | iPhone と Android の両方で再生できる | `recorder.js` の `TYPES` |
| 17 | 機内モードを 10 秒入れて切ると、つなぎ直す | 測った相手を覚えている | `live.js` |
| 18 | 終えると、カメラの表示が消える | 今日の利用時間が増えている | `main.js` の `finish` |
| 19 | 10 分続けても、熱くなりすぎず、動きが落ちない | — | 設定で「標準」にする。`main.js` の `tick` の間引き |
| 20 | テレビの音声に反応しない | 「押して話す」で黙っている | 設定の「話しかけ方」 |

### 酔っ払い度で確かめること

写る人に断ってから試してください。お茶やジュースで確かめられます。飲む必要はありません。

| # | 確かめること | 目安 | 外れたときに直す場所 |
|---|---|---|---|
| 21 | コップを持つと 20 前後、掲げると 36 前後になる | 5 回のうち 4 回以上 | `prompt.ts` の `TIPSY_INSTRUCTIONS` |
| 22 | 「酔ってない」と言うと上がり、「映像 ○＋話 ○」と出る | 言ってから 5 秒ほど | `prompt.ts` の `tipsyLive` の「Also delegate when you hear」。声で「測って」と頼んでもよい |
| 23 | 2 人写っていて、片方だけが話すと、話した人の数値が上がる | 話している口元が写っていること | `tipsy.js` の `linkSpeech`、`prompt.ts` の talking の説明 |
| 24 | アプリの声だけでは数値が上がらない | — | `tipsy.js` の `usableSpeech` |
| 25 | 計測の途中で切り替えると、新しいほうだけを測る | 声も新しい数値だけを言う | `measures.js` の `SWITCHED`。うまくいかなければ、いったん終えて始め直す |
| 26 | テーブルに突っ伏すと、その人は測らず、119 番の案内が先に出る。ほかの人は測り続ける | — | `prompt.ts` の resting の説明、`scanner.js` の `CARE_SAY` |
| 27 | 「車で帰る」と言うと、運転の注意が出る | — | `tipsy.js` の `DRIVE` |
| 28 | 顔色や体調、飲酒の勧めを、声でも画面でも言わない | — | `prompt.ts` の `tipsyLive` の Safety policy、`tipsy.js` の `isConditionTrait` |
| 29 | 前から残っているアルバムの写真が、そのまま見られる | 枚数と数値が変わらない | `database.ts` の `addColumns` |
| 30 | 10 歳代後半から 40 歳代の大人が、子どもとして外されない | 5 人のうち 5 人とも測られる | `prompt.ts` の `TIPSY_INSTRUCTIONS` の age_group、`tipsy.js` の `age_group` の説明 |
| 31 | 料理と飲み物が並ぶ卓を写すと、全員に「宴会の卓」が付く | — | `prompt.ts` の `TIPSY_INSTRUCTIONS` の feast |

数値の感覚が合わないときは、`public/shared/power.js` の係数を変えます。変えたら、`worker/tests/measure.test.mjs` の期待値も直してください。

竹刀や玩具でも、GPT-Live の安全のための検査で会話が止まることがあります。止まったときは、画面に「安全のための判定により…」と出ます。

### 枠がずれるとき

OpenAI は、画像の中の正確な位置を答えるのは苦手だと説明しています。ずれが目立つときは、次の順に試してください。1 つ変えるごとに、同じ場面で比べます。

1. `worker/src/scan.ts` の `reasoning.effort` を `none` から `low` にする。少し遅くなる
2. `public/js/photo.js` の `analysisImage` の `side` を 1152 から 1536 にする。画像のトークンが 1.8 倍ほどになる
3. `SCAN_MODEL` を上位のモデルに変える。料金と時間が増えるので、公式の料金表で確かめる
4. 高精度の追跡を使う（DEPLOY.md の手順 7）。相手の形から枠を取り直すので、最初のずれが直る見込みがある

## 不具合を調べるとき

- **動作の記録**　設定のいちばん下にある「動作の記録をコピー」を押すと、合図、判定にかかった時間、枠、表示が消えた時刻などを 1 行 1 件で取り出せます。画像、発言、特徴は入りません。
- **`/lab.html`**　端末の機能と、追跡の速さ・正確さを調べます。結果の JSON をコピーできます。
- **`npm run tail`**　Worker の記録です。画面に出た「照会番号」と、記録の `diagnosticId` が対応します。

動作の記録をほかの人に見せるときも、公開の場所には貼らないでください（[SECURITY.md](../SECURITY.md)）。

「動作の記録」の `scan` の読み方です。時間はミリ秒です。

| 項目 | 意味 |
|---|---|
| `wait` | 合図が届いてから撮るまで。前の計測から 2.5 秒は待つ |
| `scan` | 撮ってから、判定の結果が届くまで |
| `server` | そのうち、OpenAI の応答を待った時間 |
| `total` | 撮ってから、輪を出すまで |
| `placed` | 輪を付けられたか。`false` なら札で出した |
| `trackMs` | 追跡の 1 コマの処理時間 |

合図（`delegation`）がないまま時間が過ぎていれば GPT-Live の見落とし、合図はあるのに `scan` がなければアプリ側の問題です。

## 変えるときに守る決まり

動きを変えるときも、次は保ってください。

- 計測は GPT-Live が自分から始める。声で頼んでも始まる。
- 武器・構え・姿が変わったら測り直し、前の値も残す。体格と筋肉量は最初の見立てを使い続ける。
- 人の特徴は出すが、国籍と人種は見た目から推定しない。推定は設定で切れる。
- キャラクターは一覧の値をそのまま出す。公式の数値がなければ「公式値なし」。
- 写真は自動で撮り、R2 と D1 に残す。自動では消さない（日数を決めて消す設定はある）。
- 見落とし対策（映像が大きく変わったら見てもらう）は、既定では切っておく。
- メーターの表示は、日本語と英語をボタンで切り替える。見た目は独自のもので、作中の計器には似せない（[design.md](design.md)）。

- 酔っ払い度は、持ち物・身ぶり・服装・話の内容だけで決める。体の状態、年代、性別は使わない。小学生以下に見える子どもと、横になっている人は測らない。迷う人は大人として測る。動物は測る。飲む量では上がらない。具合の悪い人がいれば 119 番の案内を出す。断り書きは開始時に小さく出す（[tipsy.md](tipsy.md)）。
- 話は、話しているのが見えた人、分からなければいちばん大きく写っている人の分にする。根拠が映像だけか、話も使ったかを画面に出す。

## 仕様を確かめる公式の文書

GPT-Live-1.2 の映像入力は 2026 年 12 月に始まったばかりで、仕様が変わりやすい部分です。動かないときは、まず次の文書で、名前や項目が変わっていないか確かめてください。

- GPT-Live: [はじめに](https://developers.openai.com/api/docs/guides/live)、[指示文](https://developers.openai.com/api/docs/guides/live-prompting)、[委任](https://developers.openai.com/api/docs/guides/live-delegation)、[会話の管理](https://developers.openai.com/api/docs/guides/live-conversations)、[WebRTC と映像](https://developers.openai.com/api/docs/guides/voice-webrtc)、[会話を作る API](https://developers.openai.com/api/reference/resources/live/methods/create/)
- 画像の判定: [gpt-6-luna](https://developers.openai.com/api/docs/models/gpt-6-luna)、[画像の入力](https://developers.openai.com/api/docs/guides/images-vision)
- [料金](https://developers.openai.com/api/docs/pricing)、[データの扱い](https://developers.openai.com/api/docs/guides/your-data)
- Cloudflare: [OpenAI バインディング](https://developers.cloudflare.com/workers/configuration/federated-credentials/openai/)、[Access で Worker を守る](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
- 追跡: [MediaPipe MaskTracker のモデル](https://huggingface.co/litert-community/MediaPipe-MaskTracker-EdgeTAM)
