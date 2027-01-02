// SPDX-License-Identifier: MPL-2.0
import {recordingActivity, type RecordingActivity} from './activity.ts';
import type {ProjectRecorder, RecordingPlan, SegmentHost} from './project.ts';
import type {RecordFormat} from './options.ts';

export const RECORDER_EXTENSION_ID = 'twplusrecorder';
type Kind = Parameters<ProjectRecorder['bindRecording']>[0];
type Status = ReturnType<ProjectRecorder['status']>;
type Util = {thread?: object};
type Args = {FORMAT: RecordFormat; SOUND?: string};
type Events = NonNullable<SegmentHost['events']>;
type Runtime = {
    startHats?(opcode: string, match: {KIND: Kind}): object[];
    getTargetForStage?(): {id: string} | undefined;
};
type Locale = () => string | undefined;
const symbolPort = Symbol.for('@kubohiroya/turbowarp-named-values/symbols/v1');
const eventPort = Symbol.for('@kubohiroya/turbowarp-events/events/v1');
const unavailable = {ok: false as const, code: 'UNAVAILABLE'};

function bridgeFor(runtime: Runtime) {
    const activity = recordingActivity();
    let attached: ProjectRecorder | undefined;
    let disconnect: (() => void) | undefined;
    let snapshots = new WeakMap<object, Status>();
    const endpoint = (): Events | undefined => {
        const stage = runtime.getTargetForStage?.();
        return stage && Reflect.get(runtime, eventPort)?.forTarget(stage);
    };
    // Resolve the current stage at each use. Its identity changes when loading another SB3.
    const events = {
        bind: (source: object, event: unknown) => endpoint()?.bind(source, event as {symbolId: string}) ?? unavailable,
        tryEmit: (source: object, data: unknown) => endpoint()?.tryEmit(source, data) ?? {accepted: 0, full: 0, unavailable: 1}
    };
    return {
        events, recording: activity.recording,
        current: () => attached,
        snapshot: (thread?: object) => thread && snapshots.get(thread),
        menu(use: string): {text: string; value: string}[] {
            const stage = runtime.getTargetForStage?.();
            return stage && Reflect.get(runtime, symbolPort)?.menuItems?.(stage.id, use) || [];
        },
        symbol(value: unknown, use: string) {
            const stage = runtime.getTargetForStage?.();
            const ref = stage && Reflect.get(runtime, symbolPort)?.resolveFor?.(value, {callerTargetId: stage.id, use});
            return ref?.ok ? {symbolId: String(ref.value.id)} : undefined;
        },
        attach(api: ProjectRecorder, source: RecordingActivity, dispose: () => void) {
            disconnect?.();
            attached = api;
            const signal = new AbortController().signal;
            const report = (active: boolean) => active ? activity.start(signal) : activity.stop(signal);
            const off = source.subscribe(report);
            report(source.active());
            const reset = () => {
                snapshots = new WeakMap();
                api.subscribe((phase, error) => {
                    const KIND = error ? 'failed' : phase === 'recording' ? 'started' : phase === 'ready' ? 'ready' : undefined;
                    if (!KIND || api !== attached) return;
                    const status = api.status();
                    const threads = runtime.startHats?.(RECORDER_EXTENSION_ID + '_whenRecording', {KIND});
                    for (const thread of threads ?? []) snapshots.set(thread, status);
                });
            };
            reset();
            const detach = () => {
                if (api !== attached) return;
                attached = undefined;
                disconnect = undefined;
                off();
                report(false);
                dispose();
            };
            disconnect = detach;
            return {reset, detach};
        },
        dispose() {disconnect?.(); activity.dispose();}
    };
}
type Bridge = ReturnType<typeof bridgeFor>;
const registrations = new WeakMap<object, Bridge>();
export const registrationFor = (vm: object) => registrations.get(vm);

/** Register without initiating capture. The packaged player supplies no bridge. */
export function createRecorderExtensionClass(locale: Locale = () => 'en', bridge?: Bridge) {
    const errors = new WeakMap<object, string>();
    const status = (util: Util) => bridge?.snapshot(util?.thread) ?? bridge?.current()?.status();
    const record = (util: Util, result?: {ok: true} | {ok: false; code: string}) => {
        if (util?.thread) errors.set(util.thread, result?.ok ? '' : result?.code ?? 'UNAVAILABLE');
    };
    const prepare = async (args: Args, util: Util, plan: Pick<RecordingPlan, 'start' | 'end'>) => {
        const api = bridge?.current();
        if (!api) return record(util, unavailable);
        record(util, await api.prepare({...plan, format: args.FORMAT, sound: args.SOUND === 'tab'}, new AbortController().signal));
    };
    return class RecorderExtension {
        getInfo() {
            const ja = locale()?.startsWith('ja');
            const choice = (value: string, en: string, jp: string) => ({value, text: ja ? jp : en});
            const format = {type: 'string', menu: 'formats', defaultValue: 'video'};
            const sound = {type: 'string', menu: 'sounds', defaultValue: 'silent'};
            const start = {type: 'string', defaultValue: ja ? '出発' : 'start'};
            const end = {type: 'string', defaultValue: ja ? '到着' : 'finish'};
            const kind = {type: 'string', menu: 'kinds', defaultValue: 'ready'};
            const mark = {type: 'string', menu: 'symbols'};
            const block = (opcode: string, text: string, args = {}, blockType = 'command') =>
                ({opcode, text, blockType, arguments: args});
            return {
                id: RECORDER_EXTENSION_ID, name: ja ? 'ステージの録画' : 'Stage recorder',
                color1: '#bb425a', color2: '#a8364c', color3: '#89273b',
                blocks: [
                    block('supported', ja ? '[FORMAT] の録画に対応している' : 'can record [FORMAT]?', {FORMAT: format}, 'Boolean'),
                    block('prepare', ja ? '[FORMAT] を [SOUND] で録画する準備をして待つ' : 'prepare [FORMAT] with [SOUND] and wait',
                        {FORMAT: format, SOUND: sound}),
                    block('prepareSeconds', ja ? '[FORMAT] を [SECONDS] 秒録画する準備をして待つ' : 'prepare [FORMAT] for [SECONDS] seconds and wait',
                        {FORMAT: format, SECONDS: {type: 'number', defaultValue: 10}}),
                    block('prepareMarks', ja ? '印 [FROM] から [TO] まで [FORMAT] を録画する準備をして待つ' :
                        'prepare [FORMAT] from mark [FROM] to [TO] and wait', {FORMAT: format, FROM: start, TO: end}),
                    block('prepareSymbols', ja ? 'シンボル [FROM] から [TO] まで [FORMAT] を録画する準備をして待つ' :
                        'prepare [FORMAT] from symbol [FROM] to [TO] and wait', {FORMAT: format, FROM: mark, TO: mark}),
                    block('start', ja ? '録画を始める' : 'start recording'),
                    block('mark', ja ? '録画の印 [NAME] を付ける' : 'mark recording [NAME]', {NAME: start}),
                    block('markSymbol', ja ? '録画のシンボル [NAME] を付ける' : 'mark recording symbol [NAME]', {NAME: mark}),
                    block('stop', ja ? '録画を終了して待つ' : 'finish recording and wait'),
                    block('cancel', ja ? '録画の準備を取り消す' : 'cancel recording setup'),
                    block('status', ja ? '録画の状態' : 'recording state', {}, 'reporter'),
                    block('recording', ja ? '録画中である' : 'recording?', {}, 'Boolean'),
                    block('seconds', ja ? '録画した秒数' : 'seconds recorded', {}, 'reporter'),
                    block('format', ja ? '完成した録画の形式' : 'completed format', {}, 'reporter'),
                    {...block('whenRecording', ja ? '録画が [KIND] とき' : 'when recording [KIND]', {KIND: kind}, 'event'),
                        isEdgeActivated: false, shouldRestartExistingThreads: false},
                    block('reason', ja ? '録画の結果の理由' : 'recording reason', {}, 'reporter'),
                    block('notify', ja ? '録画が [KIND] ときにイベント [EVENT] を送る' : 'send event [EVENT] when recording [KIND]',
                        {KIND: kind, EVENT: {type: 'string', menu: 'events'}})
                ],
                menus: {
                    formats: {items: [choice('video', 'video', '動画'), choice('gif', 'GIF', 'GIF')]},
                    sounds: {items: [choice('silent', 'no sound', '音なし'), choice('tab', 'tab audio', 'タブ音声')]},
                    kinds: {items: [choice('started', 'starts', '始まった'), choice('ready', 'is ready', '完成した'), choice('failed', 'fails', '失敗した')]},
                    events: {items: 'eventMenu', acceptReporters: true}, symbols: {items: 'symbolMenu', acceptReporters: true}
                }
            };
        }
        symbolMenu() {return this.menu('general');}
        eventMenu() {return this.menu('event');}
        menu(use: string) {
            const items = bridge?.menu(use);
            return items?.length ? items : [{text: '—', value: ''}];
        }
        supported(args: Args) {return !!bridge?.current()?.supported(args.FORMAT);}
        prepare(args: Args, util: Util) {return prepare(args, util, {start: {on: 'command'}, end: {on: 'stop'}});}
        prepareSeconds(args: Args & {SECONDS: number}, util: Util) {
            return prepare(args, util, {start: {on: 'command'}, end: {on: 'seconds', seconds: Number(args.SECONDS)}});
        }
        prepareMarks(args: Args & {FROM: string; TO: string}, util: Util) {
            return prepare(args, util, {start: {on: 'mark', name: String(args.FROM)}, end: {on: 'mark', name: String(args.TO)}});
        }
        prepareSymbols(args: Args & {FROM: unknown; TO: unknown}, util: Util) {
            const from = bridge?.symbol(args.FROM, 'general'), to = bridge?.symbol(args.TO, 'general');
            if (!from || !to) return record(util, {ok: false, code: bridge ? 'INVALID_PLAN' : 'UNAVAILABLE'});
            return prepare(args, util, {start: {on: 'mark', name: from}, end: {on: 'mark', name: to}});
        }
        start(_: unknown, util: Util) {record(util, bridge?.current()?.start());}
        mark({NAME}: {NAME: string}) {bridge?.current()?.mark(String(NAME));}
        markSymbol({NAME}: {NAME: unknown}) {
            const name = bridge?.symbol(NAME, 'general');
            if (name) bridge?.current()?.mark(name);
        }
        async stop(_: unknown, util: Util) {record(util, await bridge?.current()?.stop());}
        cancel() {bridge?.current()?.cancel();}
        status(_: unknown, util: Util) {return status(util)?.phase ?? 'idle';}
        recording(_: unknown, util: Util) {return status(util)?.phase === 'recording';}
        seconds(_: unknown, util: Util) {return status(util)?.elapsed ?? 0;}
        format(_: unknown, util: Util) {return status(util)?.result?.format ?? '';}
        reason(_: unknown, util: Util) {return (util?.thread && errors.get(util.thread)) || status(util)?.error || '';}
        notify({KIND, EVENT}: {KIND: Kind; EVENT: unknown}, util: Util) {
            const event = bridge?.symbol(EVENT, 'event');
            record(util, event ? bridge?.current()?.bindRecording(KIND, event) : unavailable);
        }
    };
}

export function registerProjectRecorder(vm: {runtime?: Runtime}, offer?: (id: string, provider: ReturnType<typeof createRecorderExtensionClass>) => void,
    locale?: Locale) {
    if (!vm.runtime || !offer) return;
    const bridge = bridgeFor(vm.runtime);
    offer(RECORDER_EXTENSION_ID, createRecorderExtensionClass(locale, bridge));
    registrations.get(vm)?.dispose();
    registrations.set(vm, bridge);
    return {
        recording: bridge.recording, events: bridge.events,
        supported: (format: RecordFormat) => !!bridge.current()?.supported(format),
        dispose() {
            if (registrations.get(vm) === bridge) registrations.delete(vm);
            bridge.dispose();
        }
    };
}
