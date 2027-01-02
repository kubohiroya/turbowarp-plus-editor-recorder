// SPDX-License-Identifier: MPL-2.0
import type {RecordProblem} from './capture.ts';

const ja = {
    open: '画面の一部を録画', title: '画面の一部を録画', close: '閉じる', area: '録画する範囲', move: 'ドラッグで移動', resize: 'ドラッグで大きさを変更',
    stage: 'ステージ', code: 'コード', page: '画面全体', unseen: 'その場所は、いま画面に見えていません。', format: '保存する形式', video: '動画', gif: 'GIFアニメ', start: '始まり', end: '終わり',
    now: 'すぐに始める', tourStart: '案内の始まり', tourEnd: '案内の終わり', mark: (name: string) => `印「${name}」`,
    manual: '停止ボタンを押したとき', seconds: '秒数で決める', secondsLabel: '秒数', sound: '音も録る',
    record: '録画を始める', stop: '録画を停止', waiting: '始まりを待っています',
    tabAudio: 'このタブの音声にはステージ以外の音も含まれる場合があります。音声も記録するには別に許可してください。',
    privacy: '次の画面で「このタブ」を選ぶと、枠の中だけを録画します。枠に映るチャットの名前や発言も残ります。事前に参加者に伝えてください。チャット連携時は中継先と参加者に録画中かどうかを通知します。録画ファイルはこのパソコンに残ります。',
    whole: '枠の外に場所がないので、停止ボタンは表示しません。ブラウザーの「共有を停止」を押すと終わります。',
    tour: '案内を最初から録画する', tourNote: 'ページを読み込み直します。保存していない変更は失われます。',
    result: '録画できました', save: '保存', again: '録り直す', size: (w: number, h: number, s: number, mb: string) => `${w}×${h}、${s}秒、${mb}MB`,
    limit: (s: number) => `最長${s}秒`
};
const en: typeof ja = {
    open: 'Record part of the screen', title: 'Record part of the screen', close: 'Close', area: 'Area to record', move: 'Drag to move', resize: 'Drag to resize',
    stage: 'Stage', code: 'Code', page: 'Whole page', unseen: 'That place is not on the screen now.', format: 'Save as', video: 'Video', gif: 'Animated GIF', start: 'Start', end: 'End',
    now: 'Right away', tourStart: 'When the tour starts', tourEnd: 'When the tour ends', mark: name => `At the mark “${name}”`,
    manual: 'When I press Stop', seconds: 'After some seconds', secondsLabel: 'Seconds', sound: 'Record sound',
    record: 'Start recording', stop: 'Stop recording', waiting: 'Waiting for the start',
    tabAudio: 'Tab audio can include sounds outside the stage. Confirm separately to include tab audio.',
    privacy: 'Choose “This Tab” next. Only the inside of the frame is recorded. Chat names and messages in the frame will appear in the recording. Tell participants first. Linked chat rooms share recording status with participants and the relay. The file stays on this computer.',
    whole: 'There is no room outside the frame for a Stop button. Use “Stop sharing” in your browser to finish.',
    tour: 'Record the tour from its beginning', tourNote: 'This reloads the page. Unsaved changes are lost.',
    result: 'Recording finished', save: 'Save', again: 'Record again', size: (w, h, s, mb) => `${w}×${h}, ${s} s, ${mb} MB`,
    limit: s => `Up to ${s} seconds`
};
const problems: Record<RecordProblem, [string, string]> = {
    unsupported: ['このブラウザーでは、画面の一部だけを録画できません。パソコンの新しいChromeかEdgeで開いてください。',
        'This browser cannot record only part of the screen. Use a recent Chrome or Edge on a computer.'],
    denied: ['録画は許可されませんでした。もう一度始めて、「このタブ」の共有を許可してください。',
        'Recording was not allowed. Start again and allow sharing “This Tab”.'],
    'other-surface': ['別のタブや画面が選ばれたので、録画しませんでした。「このタブ」を選んでください。',
        'Another tab, window or screen was chosen, so nothing was recorded. Choose “This Tab”.'],
    failed: ['録画できませんでした。もう一度試してください。', 'The recording failed. Please try again.']
};
export const texts = (locale: string) => locale.startsWith('ja') ? ja : en;
export const problemText = (problem: RecordProblem, locale: string) => problems[problem][locale.startsWith('ja') ? 0 : 1];
