// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRecorderExtensionClass, registerProjectRecorder, registrationFor} from '../src/extension.ts';
import {recordingActivity} from '../src/activity.ts';
import {projectSession} from '../src/project.ts';

test('the packaged palette needs no VM, permission, media or storage', async () => {
    const Blocks = createRecorderExtensionClass(() => 'ja');
    const blocks = new Blocks();
    const data = blocks.getInfo();
    assert.equal(data.id, 'twplusrecorder');
    assert.equal(new Set(data.blocks.map(b => b.opcode)).size, data.blocks.length);
    assert.ok(data.blocks.every(block => block.blockType === 'event' || typeof Reflect.get(blocks, block.opcode) === 'function'));
    const util = {thread: {}};
    assert.equal(blocks.supported({FORMAT: 'video'}), false);
    await blocks.prepare({FORMAT: 'video', SOUND: 'silent'}, util);
    assert.equal(blocks.reason({}, util), 'UNAVAILABLE');
    assert.equal(blocks.reason({}, {thread: {}}), '');
    assert.equal(blocks.status({}, util), 'idle');
    assert.equal(blocks.format({}, util), '');
    assert.equal(blocks.seconds({}, util), 0);
    assert.equal(blocks.recording({}, util), false);
    blocks.mark({NAME: 'after'});
    blocks.cancel();
});

test('symbol marks do not match labels, and a full event queue cannot suppress recording hats', async () => {
    const notifications: object[] = [];
    const hats: {thread: object; kind: string}[] = [];
    const stage = {id: 'stage'};
    let requests = 0, releases = 0, unbound = 0;
    const vm = {runtime: {
        getTargetForStage: () => stage,
        startHats(op: string, match: {KIND: string}) {
            assert.equal(op, 'twplusrecorder_whenRecording');
            const thread = {};
            hats.push({thread, kind: match.KIND});
            return [thread];
        },
        [Symbol.for('@kubohiroya/turbowarp-named-values/symbols/v1')]: {
            resolveFor(id: string, query: {callerTargetId: string; use: string}) {
                assert.equal(query.callerTargetId, stage.id);
                assert.equal(query.use, id === 'done' ? 'event' : 'general');
                return {ok: true, value: {id}};
            },
            menuItems: () => [{text: 'same', value: 'one'}, {text: 'same', value: 'two'}]
        },
        [Symbol.for('@kubohiroya/turbowarp-events/events/v1')]: {
            forTarget(target: object) {
                assert.equal(target, stage);
                return {
                    bind(source: object, event: object) {
                        assert.deepEqual(event, {symbolId: 'done'});
                        return {ok: true, value: () => {unbound++;}};
                    },
                    tryEmit(source: object, data: object) {
                        notifications.push(data);
                        return {accepted: 0, full: 1, unavailable: 0};
                    }
                };
            }
        }
    }};
    let blocks!: InstanceType<ReturnType<typeof createRecorderExtensionClass>>;
    const handle = registerProjectRecorder(vm, (id, Provider) => {blocks = new Provider();})!;
    const session = projectSession({
        now: () => 0, busy: () => false, supported: () => true, events: handle.events,
        async request() {
            requests++;
            const track = Object.assign(new EventTarget(), {stop: () => {releases++;}});
            return {getTracks: () => [track], getVideoTracks: () => [track]} as unknown as MediaStream;
        },
        record: (_s, _f, _audio, _seconds, stop) => new Promise(resolve => {
            stop.addEventListener('abort', () => resolve({blob: new Blob(['private']), width: 10, height: 10, extension: 'gif', seconds: 1}));
        }),
        preview() {}
    });
    const activity = recordingActivity();
    const link = registrationFor(vm)!.attach(session.api, activity.recording, session.dispose);
    const util = {thread: {}};
    assert.equal(blocks.symbolMenu().length, 2);
    blocks.notify({KIND: 'ready', EVENT: 'done'}, util);
    assert.equal(requests, 0);
    await blocks.prepareSymbols({FORMAT: 'gif', FROM: 'one', TO: 'two'}, util);
    blocks.mark({NAME: 'one'});
    blocks.markSymbol({NAME: 'two'});
    assert.equal(blocks.status({}, util), 'armed');
    blocks.markSymbol({NAME: 'one'});
    blocks.markSymbol({NAME: 'two'});
    await blocks.stop({}, util);
    assert.deepEqual(hats.map(h => h.kind), ['started', 'ready']);
    assert.equal(blocks.status({}, hats[0]!), 'recording');
    assert.equal(blocks.format({}, hats[1]!), 'gif');
    assert.equal(releases, 1);
    assert.deepEqual(session.lastDelivery(), {accepted: 0, full: 1, unavailable: 0});
    assert.deepEqual(notifications, [{phase: 'ready', elapsed: 1, result: {width: 10, height: 10, format: 'gif', seconds: 1}}]);
    session.reset();
    link.reset();
    assert.equal(unbound, 1);
    assert.equal(blocks.status({}, hats[0]!), 'idle');
    const token = new AbortController();
    activity.start(token.signal);
    assert.equal(handle.recording.active(), true);
    handle.dispose();
    assert.equal(handle.recording.active(), false);
    assert.equal(blocks.supported({FORMAT: 'gif'}), false);
    assert.equal(registrationFor(vm), undefined);
});
