// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {recordingActivity} from '../src/activity.ts';

test('only actual recordings publish a pair of boolean transitions', () => {
    const {recording, start, stop, dispose} = recordingActivity();
    const events: boolean[] = [];
    const first = new AbortController(), next = new AbortController();
    first.abort();
    assert.equal(recording.active(), false);
    recording.subscribe(() => {throw Error('unavailable');});
    recording.subscribe(async () => {throw Error('unavailable');});
    recording.subscribe(() => new Promise(() => {}));
    recording.subscribe(active => events.push(active));
    const unsubscribe = recording.subscribe(() => events.push(false));
    unsubscribe();
    start(first.signal);
    stop(first.signal);
    assert.deepEqual(events, []);
    start(next.signal);
    start(next.signal);
    assert.equal(recording.active(), true);
    stop(first.signal);
    assert.equal(recording.active(), true);
    stop(next.signal);
    stop(next.signal);
    assert.equal(recording.active(), false);
    dispose();
    assert.deepEqual(events, [true, false]);
});

test('an old recording cannot clear its successor, and disposal ends the last notice', () => {
    const {recording, start, stop, dispose} = recordingActivity();
    const events: boolean[] = [];
    const first = new AbortController(), next = new AbortController();
    recording.subscribe(active => events.push(active));
    start(first.signal);
    stop(first.signal);
    start(next.signal);
    stop(first.signal);
    assert.deepEqual(events, [true, false, true]);
    dispose();
    dispose();
    stop(next.signal);
    start(first.signal);
    assert.equal(recording.active(), false);
    assert.deepEqual(events, [true, false, true, false]);
});
