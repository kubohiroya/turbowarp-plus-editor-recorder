// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {fitArea, limitSeconds, outputSize, readRecordRequest} from '../src/options.ts';

const read = (query: string) => readRecordRequest('https://editor.example/editor.html?' + query);

test('a link without a known format does not open the recorder', () => {
    assert.equal(read(''), undefined);
    assert.equal(read('record=exe'), undefined);
});
test('a link fills in the form', () => {
    assert.deepEqual(read('record=gif'), {format: 'gif', sound: false, start: {on: 'now'}, end: {on: 'stop'}});
    assert.deepEqual(read('record=video&tour=x'), {format: 'video', sound: false, start: {on: 'tour'}, end: {on: 'tour'}});
    assert.deepEqual(read('record=gif&tour=x&record_from=a&record_until=b&record_area=1,2,300,200'), {format: 'gif', sound: false,
        start: {on: 'mark', name: 'a'}, end: {on: 'mark', name: 'b'}, area: {left: 1, top: 2, width: 300, height: 200}});
    assert.deepEqual(read('record=gif&record_seconds=999')?.end, {on: 'seconds', seconds: 60});
    for (const area of ['1,2,3', '1,2,0,5', '-1,0,5,5', 'a,b,c,d']) assert.equal(read('record=gif&record_area=' + area)?.area, undefined);
    assert.deepEqual(read('record=gif&record_seconds=-4')?.end, {on: 'stop'});
});
test('every recording has a time limit', () => {
    assert.equal(limitSeconds('gif', {on: 'stop'}), 60);
    assert.equal(limitSeconds('video', {on: 'tour'}), 600);
    assert.equal(limitSeconds('gif', {on: 'seconds', seconds: 5}), 5);
});
test('the area stays on the screen', () => {
    const view = {width: 800, height: 600};
    assert.deepEqual(fitArea({left: 700, top: -20, width: 300, height: 200}, view), {left: 500, top: 0, width: 300, height: 200});
    assert.deepEqual(fitArea({left: 0, top: 0, width: 5000, height: 1}, view), {left: 0, top: 0, width: 800, height: 64});
});
test('the output has even sides and is never enlarged', () => {
    assert.deepEqual(outputSize(1281, 721, 1280), {width: 1280, height: 720});
    assert.deepEqual(outputSize(301, 101, 640), {width: 300, height: 100});
});
