# ツヨサ計（Tsuyosa Meter）

カメラに映った相手の「戦闘力」を測り、映像の上にメーターを重ねて表示する Web アプリです。
GPT-Live-1.2 が映像を見張って自分から計測を始め、 Cloudflare Workers で動きます。
また、宴会の雰囲気を 0〜100 で出す「酔っ払い度」計測モードにも切り替えられます。どちらも遊びの数値で、運転や体調の判断には使えません。

![計測中の画面](docs/images/tsuyosa-meter.jpg)

## 設置する

自分の Cloudflare と OpenAI のアカウントに設置します。
手順は **[DEPLOY.md](DEPLOY.md)** にあります。

## 詳しい説明

- [ツヨサ計の説明](docs/README.md)：できること、戦闘力の決め方、使い方、送り先と保存先、料金の目安
- [酔っ払い度の決め方](docs/tipsy.md)
- [仕組み](docs/architecture.md)
- [追跡の実測](docs/tracking.md)
- [見た目の決まり](docs/design.md)
- [確かめ方と調整](docs/testing.md)
- [安全のための注意](SECURITY.md)

## ライセンス

[MIT License](LICENSE)　© 2026 ultrathink75
