# turbowarp-plus-editor-recorder

[English](README.md)

TurboWarp Plus Editor の画面のうち、枠で選んだ部分だけを録画し、動画またはGIFアニメとして保存します。

## 使い方

1. メニューバーの「画面の一部を録画」を押します。
2. 赤い枠を動かして範囲を決めます。「ステージ」「コード」「画面全体」のボタンでも選べます。枠のつまみは、選択してから矢印キーでも動かせます。
3. 形式と、終わり方（停止ボタン、または秒数）を選び、「録画を始める」を押します。
4. ブラウザーの確認で「このタブ」の共有を許可します。
5. 録画が終わったら、内容を見て「保存」を押します。

- 録画は、そのパソコンの中だけで処理します。どこにも送信しません。
- ページの側から勝手に録画を始めることはできません。録画のたびに、利用者のクリックと、ブラウザーでの許可が必要です。
- 別のタブ、ウィンドウ、画面が選ばれたときは、何も録画せずに止めます。
- 動画は最長10分で、長い辺を1280ピクセルまでにします。形式は、ブラウザーが対応していればMP4、対応していなければWebMです。
- GIFアニメは最長60秒、長い辺は640ピクセルまで、1秒に約10コマで、音は入りません。

タブの一部だけを切り抜く機能（Region Capture）を持つ、パソコンのChromeとEdgeで使えます。対応していないブラウザーでは、ボタンを表示しません。

## 録画用のリンク

エディターのURLに次の値を付けると、設定を済ませた状態で録画の画面が開きます。録画そのものは始まりません。

| 値 | 意味 |
| --- | --- |
| `record=video`、`record=gif` | 録画の画面を開き、形式を選ぶ |
| `record_seconds=8` | 始まりから8秒で終わる |
| `record_from=印`、`record_until=印` | 案内の台本に書いた印から、または印まで録画する |
| `record_area=左,上,幅,高さ` | 録画する範囲（CSSピクセル） |

案内（`tour`、`tour_url`）のあるリンクでは、録画の準備ができるまで案内が待ち、始まりから終わりまでが録画されます。録画の画面を閉じると、案内だけが始まります。

## 組み込み

```ts
import {attachRecorder} from '@kubohiroya/turbowarp-plus-editor-recorder';

const recorder = attachRecorder({document, locale: 'ja', controls: stageControls.api, vm});
recorder.dispose();
```

案内と一緒に使うときは、案内より先に取り付けてください。案内とは `document` のイベント（`tw-plus-tour-ready` と `tw-plus-tour`）だけでつながり、互いのパッケージには依存しません。

## 開発

```sh
npm ci --ignore-scripts
npm run typecheck && npm test && npm run build
npm run test:browser
```

ライセンスは MPL-2.0 です。GIFの書き出しに [gifenc](https://github.com/mattdesl/gifenc)（MIT）を使っています。
