// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';

test('both module formats and the notices are built', async () => {
    const name = '@kubohiroya/turbowarp-plus-editor-recorder';
    for (const module of [await import(name), createRequire(import.meta.url)(name)]) {
        assert.equal(typeof module.attachRecorder, 'function'); assert.equal(typeof module.readRecordRequest, 'function');
    }
    assert.match(await readFile('THIRD_PARTY_NOTICES.txt', 'utf8'), /gifenc@1\.0\.3[\s\S]*MIT/);
    assert.match(await readFile('dist/index.d.ts', 'utf8'), /attachRecorder/);
});
