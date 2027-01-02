// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {claim, projectSession, type RecordingPlan, type SegmentHost} from '../src/project.ts';
import type {Recording} from '../src/capture.ts';
import {RecordError} from '../src/options.ts';

const plan: RecordingPlan = {format: 'gif', start: {on: 'mark', name: ' 出発 '}, end: {on: 'mark', name: '到着'}};
const manual: RecordingPlan = {format: 'video', start: {on: 'command'}, end: {on: 'stop'}};
const file: Recording = {blob: new Blob(['secret']), extension: 'gif', width: 160, height: 80, seconds: 1.5};
const signal = () => new AbortController().signal;
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(overrides: Partial<SegmentHost> = {}) {
    let count = 0, now = 0, starts = 0, stops = 0, released = 0;
    const track = Object.assign(new EventTarget(), {readyState: 'live', stop() {this.readyState = 'ended';}});
    const stream = {getTracks: () => [track], getVideoTracks: () => [track]} as unknown as MediaStream;
    const deliveries: unknown[] = [];
    const state = {close() {}, complete(_file?: Recording) {}};
    const previews: Recording[] = [];
    const host: SegmentHost = {
        now: () => now, supported: () => true, busy: () => false,
        events: {
            bind() {return {ok: true, value: () => {released++;}};},
            tryEmit(_source, payload) {
                deliveries.push(payload);
                return {accepted: 1, full: 2, unavailable: 3};
            }
        },
        async request() {count++; track.readyState = 'live'; return stream;},
        record(_stream, _format, _sound, _seconds, stop) {
            starts++;
            return new Promise(resolve => {
                state.complete = resolve;
                stop.addEventListener('abort', () => {stops++;});
            });
        },
        preview(data, close) {previews.push(data); state.close = close;},
        ...overrides
    };
    const session = projectSession(host);
    return {session, api: session.api, host, stream, state, previews, track, deliveries, advance: (ms: number) => now += ms,
        counts: () => [count, starts, stops, released]};
}

test('stage claims exclude overlapping recorders and stale releases', () => {
    const doc = {} as Document;
    const first = claim(doc)!;
    assert.equal(claim(doc), undefined);
    first();
    const second = claim(doc)!;
    first();
    assert.equal(claim(doc), undefined);
    second();
});

test('out-of-order marks record one segment and notify once, without sharing the recording', async t => {
    const f = fixture();
    t.after(f.session.dispose);
    const {api, state} = f;
    const phases: string[] = [];
    api.subscribe(() => {throw new Error('subscriber');});
    api.subscribe(phase => phases.push(phase));
    for (const kind of ['started', 'ready', 'failed'] as const) {
        const a = api.bindRecording(kind, {symbolId: 'event'});
        assert.deepEqual(api.bindRecording(kind, {symbolId: 'event'}), a);
    }
    assert.equal(api.supported('gif'), true);
    assert.deepEqual(f.counts(), [0, 0, 0, 0]);
    api.mark('出発');
    assert.deepEqual(await api.prepare(plan, signal()), {ok: true, value: undefined});
    assert.deepEqual(await api.prepare(plan, signal()), {ok: false, code: 'BUSY'});
    assert.equal(api.status().phase, 'armed');
    assert.equal(api.start().ok, false);
    api.mark('到着');
    api.mark('出発');
    api.mark('出発');
    f.advance(1500);
    assert.equal(api.status().elapsed, 1.5);
    api.mark(' 到着 ');
    const completion = api.stop();
    assert.deepEqual(f.counts(), [1, 1, 1, 0]);
    state.complete(file);
    const summary = {width: 160, height: 80, seconds: 1.5, format: 'gif'};
    assert.deepEqual(await completion, {ok: true, value: summary});
    assert.deepEqual(f.previews, [file]);
    assert.deepEqual(f.deliveries, [{phase: 'recording', elapsed: 0}, {phase: 'ready', elapsed: 1.5, result: summary}]);
    assert.deepEqual(f.session.lastDelivery(), {accepted: 1, full: 2, unavailable: 3});
    assert.deepEqual(api.status(), {phase: 'ready', elapsed: 1.5, result: summary});
    assert.equal(f.track.readyState, 'ended');
    state.close();
    assert.deepEqual(phases, ['requesting', 'armed', 'recording', 'finishing', 'ready', 'idle']);
    f.session.reset();
    assert.deepEqual(f.counts(), [1, 1, 1, 3]);
});

test('symbol IDs are distinct from labels and prepare snapshots both conditions', async t => {
    const {session, api, state} = fixture();
    t.after(session.dispose);
    const id = {symbolId: '出発'};
    await api.prepare({...plan, start: {on: 'mark', name: id}}, signal());
    id.symbolId = 'new';
    api.mark('出発'); api.mark(id);
    assert.equal(api.status().phase, 'armed');
    api.mark({symbolId: '出発'});
    assert.equal(api.status().phase, 'recording');
    state.complete(file);
    await tick();
    assert.equal(api.status().phase, 'ready');
});

test('invalid plans and unsupported or busy hosts never start a request', async () => {
    const f = fixture();
    for (const input of [{...plan, sound: true}, ...[0, NaN, Infinity, 61].map(seconds =>
        ({...plan, end: {on: 'seconds' as const, seconds}})), {...manual, end: {on: 'seconds' as const, seconds: 601}},
        ...['出発 ', '  ', 'a'.repeat(101)].map(name => ({...plan, end: {on: 'mark' as const, name}}))]) {
        assert.deepEqual(await f.api.prepare(input, signal()), {ok: false, code: 'INVALID_PLAN'});
    }
    f.host.busy = () => true;
    assert.deepEqual(await f.api.prepare(manual, signal()), {ok: false, code: 'BUSY'});
    f.host.supported = () => false;
    assert.deepEqual(await f.api.prepare(manual, signal()), {ok: false, code: 'UNAVAILABLE'});
    assert.deepEqual(f.counts(), [0, 0, 0, 0]);
});

test('a late approval is stopped and a late recording never reaches a new project', async () => {
    const f = fixture();
    let grant!: (s: MediaStream) => void;
    const request = f.host.request;
    f.host.request = () => new Promise(resolve => {grant = resolve;});
    const pending = f.api.prepare(manual, signal());
    f.api.cancel();
    assert.deepEqual(await pending, {ok: false, code: 'CANCELLED'});
    grant(f.stream);
    await tick();
    assert.equal(f.track.readyState, 'ended');
    f.host.request = request;
    await f.api.prepare(manual, signal());
    assert.equal(f.api.start().ok, true);
    const done = f.api.stop();
    f.session.reset();
    assert.deepEqual(await done, {ok: false, code: 'CANCELLED'});
    f.state.complete(file);
    await tick();
    assert.equal(f.previews.length, 0);
    assert.equal(f.api.status().phase, 'idle');
    assert.equal(f.track.readyState, 'ended');
});

test('denial, wrong surface, aborted signal, sharing loss and empty output release waiters', async t => {
    for (const problem of ['denied', 'other-surface', 'unsupported'] as const) {
        const denied = fixture({async request() {throw new RecordError(problem);}});
        assert.deepEqual(await denied.api.prepare(plan, signal()), {ok: false, code: problem.toUpperCase().replace('-', '_')});
        assert.equal(denied.api.status().phase, 'idle');
    }
    const f = fixture();
    t.after(f.session.dispose);
    const ctrl = new AbortController();
    await f.api.prepare(manual, ctrl.signal);
    ctrl.abort();
    assert.equal(f.track.readyState, 'ended');
    await f.api.prepare(manual, signal());
    f.track.dispatchEvent(new Event('ended'));
    assert.equal(f.api.status().error, 'ENDED');
    await f.api.prepare(manual, signal());
    f.api.start();
    const done = f.api.stop();
    f.state.complete(undefined);
    assert.deepEqual(await done, {ok: false, code: 'EMPTY'});
    assert.equal(f.track.readyState, 'ended');
});

test('encoder failure and timeout release the stream', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const f = fixture({async record() {throw new Error('bad encoder');}});
    await f.api.prepare(manual, signal());
    f.api.start();
    assert.deepEqual(await f.api.stop(), {ok: false, code: 'FAILED'});
    assert.equal(f.track.readyState, 'ended');
    await f.api.prepare(plan, signal());
    t.mock.timers.tick(120000);
    assert.equal(f.api.status().error, 'TIMEOUT');
    assert.equal(f.track.readyState, 'ended');
});

test('failed notifications are public, emitted once, and isolated from the next run', async () => {
    const f = fixture({async request() {throw new RecordError('denied');}});
    const binding = f.api.bindRecording('failed', {symbolId: 'declined'});
    assert.equal(binding.ok, true);
    await f.api.prepare(manual, signal());
    f.api.cancel();
    assert.deepEqual(f.deliveries, [{phase: 'idle', elapsed: 0, error: 'DENIED'}]);
    f.session.reset();
    await f.api.prepare(manual, signal());
    assert.equal(f.deliveries.length, 1);
    assert.equal(f.counts()[3], 1);
});

test('only requested video audio is offered and duration limits reach the encoder', async () => {
    for (const [format, sound, seconds] of [['gif', false, 60], ['video', false, 600], ['video', true, 2]] as const) {
        const f = fixture();
        const seen: unknown[] = [];
        f.host.request = async (kind, audio) => {seen.push([kind, audio]); return f.stream;};
        f.host.record = async (_stream, kind, audio, duration) => {
            seen.push([kind, audio, duration]);
            return {...file, extension: format === 'video' ? 'webm' : 'gif'};
        };
        await f.api.prepare({format, sound, start: {on: 'command'},
            end: sound ? {on: 'seconds', seconds} : {on: 'stop'}}, signal());
        f.api.start();
        await tick();
        assert.deepEqual(seen, [[format, sound], [format, sound, seconds]]);
        assert.equal(f.api.status().result?.format, format === 'video' ? 'webm' : 'gif');
        f.session.dispose();
    }
});

test('a stalled encoder releases stop waiters after the finishing deadline', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const f = fixture();
    await f.api.prepare(manual, signal());
    f.api.start();
    const done = f.api.stop();
    t.mock.timers.tick(30000);
    assert.deepEqual(await done, {ok: false, code: 'TIMEOUT'});
    assert.equal(f.track.readyState, 'ended');
    assert.equal(f.api.status().error, 'TIMEOUT');
});
