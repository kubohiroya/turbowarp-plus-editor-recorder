// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

// The encoder is only published for bundlers, so test it the way the package ships it.
const bundle = await build({entryPoints: ['src/gif.ts'], bundle: true, write: false, format: 'esm', platform: 'browser'});
const {createGif} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.contents).toString('base64')) as typeof import('../src/gif.ts');

/** The delay of every frame, in hundredths of a second. */
const delays = (bytes: Uint8Array) => {
    const found: number[] = [];
    for (let i = 0; i < bytes.length - 7; i++) {
        if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4 && bytes[i + 7] === 0) found.push(bytes[i + 4]! | bytes[i + 5]! << 8);
    }
    return found;
};
const solid = (red: number, dot?: number) => {
    const data = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([i === dot ? 255 - red : red, 40, 80, 255], i);
    return data;
};

test('still frames only lengthen the one before them, and the length is exact', async () => {
    const gif = createGif(16, 16);
    gif.add(solid(200), 1000); gif.add(solid(200), 1100); gif.add(solid(200, 40), 1204); gif.add(solid(200, 40), 1300);
    const blob = gif.finish(2007), bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(blob.type, 'image/gif');
    assert.equal(new TextDecoder().decode(bytes.slice(0, 6)), 'GIF89a');
    assert.deepEqual(delays(bytes), [20, 81]);
});
