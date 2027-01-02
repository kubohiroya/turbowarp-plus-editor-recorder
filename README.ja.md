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

## チャットと録画を組み合わせる

録画の枠に表示された名前と発言は、動画にも GIF にも残ります。録画前に参加者に知らせてください。招待コードと参加承認は、録画対象のタブと別のウィンドウで扱います。録画範囲に重なった要素を自動で消す機能はありません。

ホストは `recorder.recording.active()` で録画中かどうかを読み、`recorder.recording.subscribe(listener)` で開始と終了を購読できます。戻り値を呼ぶと購読を解除します。録画の許可待ち、拒否、開始の印を待つ間は開始を通知しません。停止、録画中の失敗、破棄では終了を一度だけ通知します。通知の送信完了を待たずに録画を終了します。

録画通知に対応した作品用チャットのホストには `recording: recorder.recording` を渡します。対応する中継先と参加者に伝えるのは真偽値だけです。録画ファイル、画面のデータ、保存先は渡しません。接続を外す場合は購読を解除し、以前の版に戻す場合はチャット側の設定も外します。

録画試験では、別窓に招待画面を表示した後に名前と発言をステージに重ね、動画と GIF を復号して各領域の文字と招待画面の識別色を調べます。通常はテスト用の会話表示を使います。Chat UI の配布物で確認する場合は、展開先を指定します。

```sh
CHAT_UI_DIR=/path/to/turbowarp-chat-ui npm run test:browser
```

## 開発

```sh
npm ci --ignore-scripts
npm run typecheck && npm test && npm run build
npm run test:browser
```

ライセンスは MPL-2.0 です。GIFの書き出しに [gifenc](https://github.com/mattdesl/gifenc)（MIT）を使っています。

## 作品からの区間指定

Plus Editor は拡張を読み込む前に `registerProjectRecorder(vm, offer, getLocale)` を呼び、同じ VM で `attachRecorder({vm, document, locale, controls})` を呼ぶ。前者は作品用の `twplusrecorder` を登録し、後者はステージの確認、共有の停止、プレビューを担当する。独自ホストは `project` に `ProjectRecordingHost` を渡して確認画面を差し替えられる。既存の手動録画とツアーはそのまま使える。同じ表示面で録画の準備が重なると、作品側は `BUSY` を受け取る。録画できるかの照会は許可を要求しない。実行画面を表示し、準備ブロックで「ステージの録画を許可」を押して共有する。作品チャットには登録時の `recording` を渡す。配布 HTML では `createRecorderExtensionClass(getLocale)` で同じブロックを登録する。録画機能を持たないプレイヤーでは状態は `idle`、準備の結果は `UNAVAILABLE` になり、作品を続けられる。

準備ブロックで命令、秒数、名前付きの印、一般用シンボルのいずれかを使う。シンボルとイベントはステージから参照可能な定義に限る。開始・完成・失敗はハットごとに結果を保持する。イベント送信を登録しても録画は始まらない。

- `stage()` で現在のステージ表示枠を返す。ホストは `confirm(request)` で対象と `notice` を示す。タブの音声を希望する場合は `soundNotice` を表示し、音声用の確認を別に取る。本人が押したボタンのイベントから `request.approve(event, audioConfirmed)` を呼ぶ。拒否や停止は `request.stop()` で行う。共有中の表示と停止ボタンは録画範囲の外に置き、`request.signal` の中断時に外す。許可待ちと開始待ちはそれぞれ最長120秒。
- `preview(file, close)` はホストだけが受け取る。本人に保存か破棄を選んでもらい、プレビューを閉じるときに生成した URL を解放して `close()` を呼ぶ。作品が受け取る結果は形式・幅・高さ・秒数に限る。
- `events` に所有者のイベント送受信口を渡すと、`bindRecording` で開始・完成・失敗を登録できる。印には前後の空白を除いた1〜100文字の名前か一般用シンボルの `{symbolId}` を使う。ID と同名の文字列は区別する。
- VM の全停止、再実行、作品の読み込み、破棄で登録と録画を解除する。ホストは VM を渡し、表示面の破棄時にハンドルの `dispose()` を呼ぶ。

録画を断っても本編を実行する例。

```ts
const recorder = handle.project;
await recorder?.prepare({
    format: 'gif', start: {on: 'mark', name: '出発'}, end: {on: 'mark', name: '到着'}
}, signal);
recorder?.mark('出発');
await playScene();
recorder?.mark('到着');
```

切り戻す場合は表示と登録の両方を `dispose()` し、登録を外して`project` を渡さない従来の接続へ戻す。
