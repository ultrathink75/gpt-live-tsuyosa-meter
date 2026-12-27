# 仕組み

## ドメインモデル

中心にあるのは「被写体（Subject）」と「計測（Reading）」です。1 人の相手を何度も測り、測るたびに計測が 1 件増えます。観察（Observation）は AI が見たこと、戦闘力（power）はアプリが決めた数値で、この 2 つを分けているのが設計の要です。測るものが酔っ払い度でも、この形は変わりません（[下の図](#酔っ払い度の図)）。

```mermaid
erDiagram
  SESSION ||--o{ SUBJECT : "会話のあいだに見つけた相手"
  SUBJECT ||--|{ READING : "測るたびに 1 件増える"
  READING ||--|| OBSERVATION : "AI が見たこと"
  CHARACTER |o--o{ READING : "一覧と姿が一致したら、その値"
  POWER_RULE ||--o{ READING : "それ以外は、係数の掛け算"
  SUBJECT ||--o| TRACK : "画面で追っているあいだだけ"
  CAPTURE ||--o{ READING : "写真に写った計測"

  SESSION {
    string rid PK "会話の ID。画面が決める"
    string owner "使っている人の印。メールアドレスのハッシュ"
    string state "pending / open / closed"
    int seconds "利用した秒数"
  }
  SUBJECT {
    string id PK "相手の ID"
    string tag "札。A、B のように付け、AI に「同じ相手」と答えさせる"
    string kind "person / animal / character / other"
    object base "体格、筋肉量、年代、性別の最初の見立て"
    object declared "本人の名乗りや字幕で分かった紹介"
    boolean visible "いま画面に出ているか"
  }
  READING {
    string id PK "計測の ID"
    int power "戦闘力。公式値のないキャラクターは null"
    object display "キャラクターの表示文字。日本語と英語"
    object previous "変わる前の値"
  }
  OBSERVATION {
    object box "相手を囲む枠。0〜1"
    string size "その種の大きさ"
    int build "体格。0〜10"
    int muscle "筋肉量。0〜10"
    string weapon "none / improvised / melee / ranged"
    string stance "relaxed / ready / attacking"
    array traits "服装や持ち物"
  }
  CHARACTER {
    string id PK "キャラクターと姿の組み合わせ"
    string name "名前"
    string form "見分ける姿"
    int value "目盛りに使う数値"
    string source "典拠"
  }
  POWER_RULE {
    object base "大きさごとの基準値"
    number buildStep "体格が 2 倍になる段階"
    number muscleStep "筋肉量が 2 倍になる段階"
    object weapon "武器の倍率"
    object stance "構えの倍率"
  }
  TRACK {
    object box "いまの枠"
    number score "確からしさ"
    boolean lost "見失っているか"
  }
  CAPTURE {
    string id PK "写真の ID"
    int takenAt "撮った時刻"
    string reason "new / changed / voice / manual"
    string source "camera / screen / demo"
  }
```

### 酔っ払い度の図

戦闘力との違いは 2 つです。観察が「手がかりの集まり」になることと、発言（Utterance）が加わることです。発言は、だれの話かを確かめる段（SpeechLink）を通ってからでないと、計測の根拠になりません。

```mermaid
erDiagram
  SUBJECT ||--|{ TIPSY_READING : "測るたびに 1 件増える"
  TIPSY_READING ||--|| TIPSY_OBSERVATION : "AI が見つけた手がかり"
  UTTERANCE }o--o| SPEECH_LINK : "頼みの言葉とアプリの声は除く"
  SPEECH_LINK |o--o| SUBJECT : "話している人か、いちばん大きく写っている人"
  SPEECH_LINK ||--o{ SPEECH_CUE : "文字起こしにある言い回し"
  SUBJECT ||--o{ SPEECH_CUE : "2 分間覚えておく"
  SPEECH_CUE }o--o{ TIPSY_READING : "話の分"
  TIPSY_RULE ||--o{ TIPSY_READING : "重みと段階"

  SUBJECT {
    string id PK "相手の ID"
    string tag "札"
    boolean visible "いま画面に出ているか"
  }
  TIPSY_READING {
    string id PK "計測の ID"
    string mode "tipsy。戦闘力の計測は power"
    int tipsy "酔っ払い度。0〜100"
    int fromVideo "映像だけの数値"
    int fromSpeech "話を足して増えた分"
    string why "話を足せなかった理由。off / silent / unknown"
  }
  TIPSY_OBSERVATION {
    object box "相手を囲む枠。0〜1"
    array video "見えた手がかり"
    boolean talking "撮った瞬間に話しているのが見えたか"
    array traits "見分けるための服装や持ち物"
  }
  UTTERANCE {
    string text "文字起こし。記録には残さない"
    int from "聞こえ始めた時刻"
    int to "聞こえ終わった時刻"
  }
  SPEECH_LINK {
    int index "写っている人の番号。だれも写っていなければ -1"
    string owner "設定。auto / subject / off"
  }
  SPEECH_CUE {
    string cue PK "言い回しの種類"
    int heardAt "最後に確かめた時刻"
  }
  TIPSY_RULE {
    object video "映像の手がかりの重み"
    object speech "話の手がかりの重み"
    int step "変わったとみなす差"
  }
```

小学生以下に見える子どもと、突っ伏している人は、観察を整える段（`normalizeTipsy`）で外れるので、計測にはなりません。宴会の卓が写っていれば、同じ段で場の手がかり `feast` を全員に足します。

| 言葉 | コード |
|---|---|
| 観察の形、AI の答えの検証 | `public/shared/observation.js` |
| 戦闘力の式 | `public/shared/power.js` |
| 酔っ払い度の観察の形、式、だれの話か、止める言葉 | `public/shared/tipsy.js` |
| 2 つのモードの見せ方の違い | `public/shared/reading.js` |
| キャラクターの一覧 | `public/shared/characters.js`（`data/*.csv` から作る） |
| 表示する文字 | `public/shared/format.js` |
| 被写体と計測の管理 | `public/js/board.js`、酔っ払い度は `public/js/tipsy-board.js` |

`public/shared/` は、ブラウザと Worker の両方から読みます。

## 計測の流れ

```mermaid
sequenceDiagram
  participant G as GPT-Live-1.2
  participant A as 画面
  participant W as Worker
  participant L as gpt-6-luna
  A->>G: 映像と音声（WebRTC）
  Note over G: 測っていない相手や、変化に気づく
  G->>A: session.delegation.created
  A->>G: 空の thinking（相づちを止める）
  A->>A: 1 枚撮り、そのコマを覚えておく
  A->>W: POST /api/scan（画像、計測済みの一覧）
  W->>L: Responses API（形を固定した JSON）
  L-->>A: 特徴と枠
  A->>A: 戦闘力を決め、同じ相手か見分ける
  A->>G: commentary（声で伝える内容）
  A->>A: 撮った瞬間から今まで早送りして、枠を追いつかせる
  A->>A: メーターを出し、写真を作る
  A->>W: POST /api/captures（写真と計測）
  A->>G: thinking（計測済みの一覧）
```

ポイントは 4 つです。

**GPT-Live は「いつ測るか」だけを決める**　GPT-Live が見る映像は間引かれ、縮められています。細かい特徴はアプリが撮った 1 枚で判定します。GPT-Live の役目は、映像を見張って合図を出すことと、結果を声で伝えることです。

**クライアント委任を使う**　GPT-Live の[委任](https://developers.openai.com/api/docs/guides/live-delegation)には、OpenAI 側のモデルに任せる方式と、アプリに任せる方式があります。アプリに任せる方式では、裏のモデルの往復が 1 回減ります。その分だけ速く、安く、失敗する場所も少なくなります。

**声と画面の数値を一致させる**　声に出してもらう文も、画面と同じ関数で作った文字列を渡します。

**撮った瞬間に戻って追いつく**　判定には 1〜2 秒かかり、そのあいだに相手は動きます。撮った瞬間のコマから今のコマまでを早送りで追い直し、追いつけた相手にだけ輪を付けます。追いつけなかった相手は、切り抜きを添えた札で結果を出します（[追跡](tracking.md)）。

### モードの切り替え

計測の流れは 1 本で、答えの読み方、計測盤、声の言葉だけを `measures.js` で差し替えます。

- 計測盤はモードごとに分かれています。切り替えると、測っている途中の結果を捨て、出ているメーターを消します。
- 会話の途中で切り替えたときは、つなぎ直さずに `session.instructions.append` で新しい決まりを伝えます。GPT-Live の `instructions` は途中で書き換えられず、足すことだけができるためです。次につなぐときは、そのモードの指示文で始まります。
- 判定（`/api/scan`）には、画面が `mode` を送ります。`tipsy` 以外の値は戦闘力として扱います。

### 同じ相手かどうか

`Board.apply` が、次の順に照らし合わせます。

1. AI が答えた札（`track`）と、枠の重なり
2. 残りが 1 対 1 で、性別や種類に食い違いがなければ、同じ相手

画面から消えた相手も、3 分間は札を覚えておきます。映っているはずなのに判定に 2 回続けて出てこない相手は、追跡が別の物に付いたとみなして表示を消します。

### 変化の種類

| `change` | 意味 | 声 | 撮影 |
|---|---|---|---|
| `new` | 初めての相手 | 伝える | する |
| `changed` | 武器、構え、姿が変わった。酔っ払い度では、数値が 6 以上動いたか、段階が変わった | 前の値からの上がり下がりも伝える | する |
| `repeat` | 声で頼まれて測り直した、名乗りが加わった | 伝える | する |
| `same` | 変わっていない | 黙っている | しない |
| `back` | 消えていた相手が、同じ姿で戻った | 黙っている | しない |

## GPT-Live とのやり取り

`public/js/live.js` が接続を受け持ちます。計測のことは何も知らないので、ほかの用途の画面にもそのまま使えます。計測の指示文は `worker/src/prompt.ts` にまとめています。

| 向き | イベント | 使い方 |
|---|---|---|
| 受信 | `session.delegation.created` | 計測の合図 |
| 受信 | `session.input_transcript.delta` / `output_transcript.delta` | 字幕、名乗りの確認、「測って」の聞き取り |
| 受信 | `session.usage.updated` / `session.closed` | 利用時間 |
| 送信 | `session.thinking.append` | 声に出さずに知らせること。計測済みの一覧など |
| 送信 | `session.commentary.append` | 声に出してほしい結果 |
| 送信 | `session.instructions.append` | 映像の切り替えなど、ふるまいの指示 |
| 送信 | `session.close` | 終了 |

始めた直後の「計測を始めます」は、会話を作るときの `input` に入れた文で頼みます。必ず言うとは限らないと、公式の文書に書かれています。

1 回に送れる文は 500 トークンまでです。計測済みの一覧は最大 6 件に絞っていて、いちばん長い場合でも約 330 トークンに収まります。

声で頼まれたのに 2.6 秒たっても合図が来なければ、アプリが代わりに計測を始めます。

## Worker の API

`/api/` のすべてで、Cloudflare Access の JWT の署名・AUD・発行元・期限を確かめます。

| 方法 | パス | 内容 |
|---|---|---|
| GET | `/api/config` | 画面の初期設定 |
| GET | `/api/check` | 接続の確認。モデルの一覧を読むだけで、料金はかからない |
| GET | `/api/limits` | 今日の残り |
| POST | `/api/session` | 会話を始める（SDP の交換） |
| POST | `/api/recover` | 接続の応答だけが失われたとき、同じ応答を取り直す |
| POST | `/api/usage` | 利用時間の記録。30 秒ごと |
| POST | `/api/scan` | 1 枚の画像から特徴を読み取る。会話中だけ受け付ける |
| GET / POST | `/api/captures` | 写真の一覧と保存 |
| GET | `/api/captures/:id/image`、`/thumb` | 写真の本体と縮小版 |
| POST | `/api/captures/delete` | 写真の削除 |
| GET | `/api/model/mask-tracker` | 高精度の追跡のモデル |

画面から送れるのは選択肢の値だけで、指示文やモデルの名前は差し替えられません。

## 保存するもの

| 置き場 | 中身 |
|---|---|
| D1 `sessions` | 会話ごとの利用時間。1 日の上限の計算に使う |
| D1 `answers` | 接続の応答の控え。60 秒で無効になる |
| D1 `daily_actions` | 判定と保存の回数 |
| D1 `captures`、`readings` | 写真の場所と、写った計測。`readings.mode` で戦闘力と酔っ払い度を分ける |
| R2 `captures/<持ち主>/<日付>/<時刻>-<ID>.jpg` | 写真と縮小版（`.thumb.jpg`） |
| R2 `models/mask-tracker.task` | 高精度の追跡のモデル（任意） |
| 端末（IndexedDB） | R2 へ送り終えていない写真。届いたら消す |
| 端末（localStorage） | 設定と、送り終えていない利用時間 |

表の定義は `worker/src/schema.sql` にあり、Worker が最初に使うときに作ります。酔っ払い度の 3 列（`mode`、`tipsy`、`previous_tipsy`）がない前の版の表には、Worker が列だけを足します。すでにある行は書き換えません。前の版の Worker に戻しても、そのまま動きます。撮影した写真は、先に端末へ控えてから送るので、通信が切れても失われません。

## 画面のファイル

| ファイル | 役目 |
|---|---|
| `main.js` | 全体の組み立て |
| `live.js`、`usage.js` | GPT-Live との接続、つなぎ直し、利用時間 |
| `scanner.js` | 合図から結果までの計測の流れ |
| `measures.js` | 戦闘力と酔っ払い度の違いをまとめる |
| `board.js`、`tipsy-board.js` | 被写体と計測の管理。DOM に触れない |
| `tracks.js`、`tracker/` | 追跡 |
| `hud.js`、`ring.js` | メーターの描画。画面、写真、録画で共通 |
| `photo.js`、`store.js`、`album.js`、`zip.js` | 撮影、控えと送信、アルバム |
| `recorder.js` | 録画 |
| `captions.js`、`sfx.js`、`dial.js` | 字幕、効果音、開始画面の文字盤 |
| `demo.js`、`scene.js` | 体験モード。GPT-Live と判定モデルの代役 |
| `journal.js` | 動作の記録。設定からコピーできる |
| `lab.js`（`/lab.html`） | 端末を調べる画面 |

## ほかの Worker に載せ替えるとき

GPT-Live の接続だけを受け持つ汎用の Worker を作る場合、このアプリに固有なのは次の 4 つです。

- `worker/src/prompt.ts` — 指示文と、判定の規則
- `worker/src/scan.ts` — 画像の判定
- `worker/src/captures.ts` — 写真の保存
- `worker/src/model.ts` — 追跡のモデルの配信

`sessions.ts`、`access.ts`、`openai.ts`、`database.ts`、`http.ts` と、画面側の `live.js`、`usage.js`、`api.js`、`media.js` は、計測に関係なく使えます。
