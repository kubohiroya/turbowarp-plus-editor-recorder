// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {type TestContext} from 'node:test';
import {build} from 'esbuild';
import {chromium, type Page} from '@playwright/test';

// The stage is green and everything outside it is red, so a recording shows whether it was cropped.
const html = `<!doctype html><style>body{margin:0;background:#f00;height:100vh}
[data-gui-stage]{position:absolute;left:200px;top:100px;width:320px;height:240px;background:#0c0}
#dot{position:absolute;left:0;top:0;width:40px;height:40px;background:#00f}</style><div><div data-gui-stage><div id="dot"></div></div></div><script src="/app.js"></script>`;
async function editor(t: TestContext, query = '', allow = true) {
    for (const flag of ['E2E_HEADED', 'E2E_NATIVE', 'TW_PLUS_NATIVE_INPUT']) assert.notEqual(process.env[flag], '1');
    const bundle = await build({stdin: {resolveDir: process.cwd(), loader: 'ts', contents: `
        import {attachRecorder, registerProjectRecorder} from './src/index.ts';
        const controls = {addButton(options) {window.control = options; window.shown = {}; window.added = (window.added || 0) + 1;
            return {update: state => Object.assign(window.shown, state), focus() {}, dispose() {}};}};
        const vm = {on: (event, listener) => {window.loaded = listener;}, removeListener() {}};
        window.offerBlocks = () => {
            window.recorder.dispose();
            window.hats = [];
            const listeners = window.runtimeListeners = new Map();
            vm.runtime = window.runtime = {
                on: (kind, listener) => listeners.set(kind, listener),
                off: (kind, listener) => {if (listeners.get(kind) === listener) listeners.delete(kind);},
                emit: kind => listeners.get(kind)?.(),
                startHats(op, fields) {
                    const thread = {};
                    window.hats.push({op, fields, thread});
                    return [thread];
                }
            };
            window.host = registerProjectRecorder(vm, (id, Blocks) => {window.blocks = new Blocks();});
            window.util = {thread: {}};
            window.attach();
            window.host.recording.subscribe(active => window.activity.push(active));
        };
        window.attachProject = project => {window.recorder = attachRecorder({document, locale: 'en', controls, vm, project});};
        window.attach = () => {window.recorder = attachRecorder({document, locale: 'en', controls, vm});}; attach();
        window.activity = [];
        window.recorder.recording.subscribe(active => window.activity.push(active));
        window.tour = detail => document.dispatchEvent(new CustomEvent('tw-plus-tour', {detail}));
        // What the guide does before it starts.
        window.go = async () => {const waits = []; document.dispatchEvent(new CustomEvent('tw-plus-tour-ready', {detail: {wait: item => waits.push(item)}}));
            await Promise.all(waits); window.touring = true; tour({type: 'start'});};
        setInterval(() => {const dot = document.querySelector('#dot'); dot.style.left = (parseInt(dot.style.left || 0) + 20) % 280 + 'px';}, 100);
    `}, bundle: true, write: false, platform: 'browser'});
    const server = createServer((request, response) => {
        const script = request.url === '/app.js';
        response.setHeader('content-type', script ? 'text/javascript' : 'text/html'); response.end(script ? bundle.outputFiles[0]!.text : html);
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => server.close());
    const browser = await chromium.launch({headless: true, channel: 'chromium', args: allow ? ['--auto-accept-this-tab-capture'] : ['--auto-reject-this-tab-capture']});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1000, height: 640}});
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${query}`);
    return page;
}
const value = (page: Page, name: string) => page.evaluate(key => (window as any)[key], name);
const record = (page: Page) => page.getByRole('button', {name: 'Start recording'}).click();
async function saved(page: Page) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', {name: 'Save'}).click()]);
    return {name: download.suggestedFilename(), bytes: await readFile(await download.path())};
}
/** The corners and the size of what was recorded. */
const corners = (page: Page) => page.evaluate(async () => {
    const root = document.querySelector('[data-tw-plus-recorder]')!.shadowRoot!;
    const media = root.querySelector<HTMLVideoElement | HTMLImageElement>('video,img')!;
    // A seek makes sure that a decoded frame is there to be read.
    if (media instanceof HTMLVideoElement) await new Promise(resolve => {media.onseeked = resolve; media.currentTime = 0.5;});
    else await media.decode();
    const canvas = document.createElement('canvas');
    canvas.width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
    canvas.height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
    const context = canvas.getContext('2d')!; context.drawImage(media, 0, 0);
    return {width: canvas.width, height: canvas.height, pixels: ([[4, canvas.height / 2], [canvas.width - 5, 4], [4, canvas.height - 5], [canvas.width - 5, canvas.height - 5], [100, canvas.height - 2]] as const)
        .map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3))};
});
const green = (pixel: number[]) => pixel[1]! > 150 && pixel[0]! < 70 && pixel[2]! < 70;

test('a video holds only the framed area and stops with the button', async t => {
    const page = await editor(t);
    assert.deepEqual(await value(page, 'shown'), {visible: true, expanded: false});
    await page.evaluate(() => (window as any).control.onClick());
    await record(page);
    await page.getByRole('status').or(page.getByText(/^\ds$/)).first().waitFor();
    await page.waitForTimeout(1500);
    // Neither the panel nor the button may be inside the frame.
    const stop = (await page.getByRole('button', {name: 'Stop recording'}).boundingBox())!;
    assert.ok(stop.y > 340);
    await page.getByRole('button', {name: 'Stop recording'}).click();
    await page.getByText('Recording finished').waitFor();
    await page.getByRole('button', {name: 'Stop recording'}).waitFor({state: 'hidden'});
    const seen = await corners(page);
    // Chromium can return either CSS or physical pixels on a Retina display.
    assert.ok(seen.width === 320 || seen.width === 640);
    assert.equal(seen.height, seen.width * 3 / 4);
    assert.ok(seen.pixels.every(green), JSON.stringify(seen.pixels));
    const file = await saved(page);
    assert.match(file.name, /^turbowarp-plus-\d{8}-\d{6}\.(mp4|webm)$/);
    assert.ok(file.bytes.length > 1000);
    assert.deepEqual(await value(page, 'activity'), [true, false]);
});

test('a GIF ends by itself after the chosen seconds', async t => {
    const page = await editor(t, '?record=gif&record_seconds=2');
    await record(page);
    await page.getByText('Recording finished').waitFor({timeout: 15000});
    const seen = await corners(page);
    // Chromium can return either CSS or physical pixels on a Retina display.
    assert.ok(seen.width === 320 || seen.width === 640);
    assert.equal(seen.height, seen.width * 3 / 4);
    assert.ok(seen.pixels.every(green), JSON.stringify(seen.pixels));
    const file = await saved(page);
    assert.deepEqual(await value(page, 'activity'), [true, false]);
    assert.match(file.name, /\.gif$/); assert.equal(file.bytes.subarray(0, 6).toString(), 'GIF89a');
    // Several frames, not one still picture.
    assert.ok(file.bytes.toString('latin1').split('\x21\xf9\x04').length > 8);
});

test('a tour waits for the recording and its marks bound it', async t => {
    const page = await editor(t, '?tour=x&record=video&record_from=a&record_until=b&record_area=200,100,320,240');
    await page.evaluate(() => {void (window as any).go();});
    await page.waitForTimeout(300);
    assert.equal(await value(page, 'touring'), undefined);
    await record(page);
    await page.waitForFunction(() => (window as any).touring);
    assert.equal(await page.getByText('Waiting for the start').isVisible(), true);
    assert.deepEqual(await value(page, 'activity'), []);
    await page.evaluate(() => (window as any).tour({type: 'mark', name: 'a'}));
    await page.getByText(/^1s$/).waitFor();
    assert.deepEqual(await value(page, 'activity'), [true]);
    await page.evaluate(() => (window as any).tour({type: 'mark', name: 'b'}));
    await page.getByText('Recording finished').waitFor();
    assert.deepEqual(await value(page, 'activity'), [true, false]);
    // The tour has gone by, so the next recording cannot wait for it.
    await page.getByRole('button', {name: 'Record again'}).click();
    assert.equal(await page.getByLabel('Start', {exact: true}).count(), 0);
    assert.equal(await page.getByRole('link', {name: 'Record the tour from its beginning'}).count(), 1);
});

test('closing the panel lets the tour play, and the link does not open it again', async t => {
    const page = await editor(t, '?tour=x&record=video');
    // The editor may attach again while it starts. The reader has not answered yet, so the panel stays.
    await page.evaluate(() => {(window as any).recorder.dispose(); (window as any).attach();});
    await page.evaluate(() => {void (window as any).go();});
    await page.getByRole('button', {name: 'Close'}).click();
    await page.waitForFunction(() => (window as any).touring);
    await page.evaluate(() => {(window as any).recorder.dispose(); (window as any).attach();});
    assert.equal(await page.locator('[data-tw-plus-recorder],[data-tw-plus-recorder-area]').count(), 0);
});

test('a refused permission is explained and nothing is recorded', async t => {
    const page = await editor(t, '', false);
    await page.evaluate(() => (window as any).recorder.open());
    await record(page);
    await page.getByRole('alert').filter({hasText: 'Recording was not allowed'}).waitFor();
    assert.equal(await page.getByRole('link', {name: 'Save'}).count(), 0);
    assert.deepEqual(await value(page, 'activity'), []);
});

test('the frame moves by drag and by keys, and the button survives a project load', async t => {
    const page = await editor(t);
    await page.evaluate(() => (window as any).recorder.open());
    const area = () => page.locator('[data-tw-plus-recorder-area]').boundingBox();
    const move = page.getByRole('button', {name: 'Drag to move'}), at = (await move.boundingBox())!;
    await page.mouse.move(at.x + 10, at.y + 10); await page.mouse.down(); await page.mouse.move(at.x - 40, at.y + 40); await page.mouse.up();
    assert.deepEqual(await area(), {x: 150, y: 130, width: 320, height: 240});
    await page.getByRole('button', {name: 'Drag to resize'}).press('ArrowRight');
    assert.deepEqual(await area(), {x: 150, y: 130, width: 330, height: 240});
    await page.evaluate(() => (window as any).loaded());
    assert.equal(await value(page, 'added'), 2);
    assert.deepEqual(await value(page, 'shown'), {visible: true, expanded: true});
});

test('a place that is not visible is not chosen, and the panel leaves the frame free', async t => {
    const page = await editor(t);
    const area = () => page.locator('[data-tw-plus-recorder-area]').boundingBox();
    await page.evaluate(() => {const cover = document.createElement('main'); cover.id = 'cover'; cover.style.cssText = 'position:fixed;inset:0;background:#fff'; document.body.append(cover);
        (window as any).recorder.open();});
    assert.deepEqual(await area(), {x: 0, y: 0, width: 1000, height: 640});
    await page.getByRole('button', {name: 'Stage', exact: true}).click();
    await page.getByRole('alert').filter({hasText: 'not on the screen'}).waitFor();
    await page.evaluate(() => {document.querySelector('#cover')!.remove(); document.querySelector<HTMLElement>('[data-gui-stage]')!.style.left = '640px';});
    await page.getByRole('button', {name: 'Stage', exact: true}).click();
    assert.deepEqual(await area(), {x: 640, y: 100, width: 320, height: 240});
    assert.ok((await page.getByRole('dialog').boundingBox())!.x < 100);
});

test('a browser without region capture offers no button', async t => {
    const page = await editor(t);
    await page.addInitScript(() => {delete (window as any).CropTarget;});
    await page.goto(page.url() + '?tour=x&record=gif');
    assert.equal(await value(page, 'control'), undefined);
    await page.getByText('This browser cannot record only part of the screen').waitFor();
    await page.evaluate(() => {void (window as any).go();});
    await page.waitForFunction(() => (window as any).touring);
});

test('the panel and the Stop button work over a modal dialog, and outlive it', async t => {
    const page = await editor(t, '?record=video&tour_url=a.txt');
    await page.evaluate(() => {
        void (window as any).go();
        const dialog = document.createElement('dialog');
        dialog.innerHTML = '<button>View project</button>';
        dialog.querySelector('button')!.onclick = () => {dialog.close(); dialog.remove();};
        document.body.append(dialog); dialog.showModal();
    });
    await record(page);
    await page.waitForFunction(() => (window as any).touring);
    await page.waitForTimeout(600);
    await page.getByRole('button', {name: 'View project'}).click();
    await page.waitForTimeout(600);
    await page.evaluate(() => (window as any).tour({type: 'end'}));
    await page.getByRole('link', {name: 'Save'}).waitFor();
    assert.match((await saved(page)).name, /\.(mp4|webm)$/);
    // Removed together with a dialog, the open panel comes back.
    await page.evaluate(() => {const dialog = document.createElement('dialog'); document.body.append(dialog); dialog.showModal();});
    await page.waitForFunction(() => document.querySelector('dialog [data-tw-plus-recorder]'));
    await page.waitForTimeout(250);
    await page.evaluate(() => document.querySelector('dialog')!.remove());
    await page.getByRole('button', {name: 'Close'}).click();
    assert.equal(await page.locator('[data-tw-plus-recorder]').count(), 0);
});

/** Use the published Chat UI when supplied. The default fixture has no package or network dependency. */
async function showChat(page: Page) {
    if (process.env.CHAT_UI_DIR) {
        await page.evaluate(() => {
            const stage = document.querySelector('[data-gui-stage]')!;
            (window as any).Scratch = {
                vm: {runtime: {startHats: () => []}},
                extensions: {unsandboxed: true, register: (ui: unknown) => {(window as any).chatUI = ui;}},
                renderer: {addOverlay: (el: HTMLElement) => stage.append(el), removeOverlay: (el: HTMLElement) => el.remove()},
                translate: (text: string) => text, Cast: {toString: String}, BlockType: {}, ArgumentType: {}
            };
        });
        await page.addScriptTag({path: process.env.CHAT_UI_DIR + '/dist/turbowarp-chat-ui.js'});
        await page.evaluate(() => {
            const ui = (window as any).chatUI, util = {thread: {}};
            const args = {VIEW: 'room', SPEAKER: 'host'};
            ui.createView(args, util);
            ui.setSpeaker({...args, NAME: 'Speaker', SIDE: 'left'}, util);
            ui.say({...args, TEXT: 'Message'}, util);
            ui.showView({...args, AREA: 'full'}, util);
        });
    } else {
        await page.evaluate(() => {
            const log = document.createElement('section');
            log.style.cssText = 'position:absolute;left:20px;top:60px;background:white;font:20px/40px sans-serif;color:black';
            log.innerHTML = '<div>Speaker</div><div>Message</div>';
            document.querySelector('[data-gui-stage]')!.append(log);
        });
    }
}

for (const format of ['video', 'gif']) test(`${format} includes the chat but excludes the invitation window`, async t => {
    const page = await editor(t, '?record=' + format + '&record_seconds=3');
    await page.getByText(/Chat names and messages/).waitFor();
    await record(page);
    await page.waitForFunction(() => (window as any).recorder.recording.active());
    const dialog = page.waitForEvent('popup');
    await page.evaluate(() => {
        const other = window.open('', '_blank', 'popup,width=450,height=560')!;
        other.document.body.style.background = '#ff00ff';
        other.document.body.textContent = 'Invitation and admission';
    });
    const popup = await dialog;
    await popup.getByText('Invitation and admission').waitFor();
    // Only show the names and posts after opening the invitation window.
    await showChat(page);
    const stage = page.locator('[data-gui-stage]');
    const bounds = (await stage.boundingBox())!;
    const boxes = await Promise.all(['Speaker', 'Message'].map(async text => {
        const item = stage.getByText(text, {exact: true});
        await item.waitFor({timeout: 5000});
        const box = (await item.boundingBox())!;
        return {...box, x: box.x - bounds.x, y: box.y - bounds.y};
    }));
    await page.getByRole('link', {name: 'Save'}).waitFor({timeout: 12000});
    assert.ok(!popup.isClosed());
    const result = await page.evaluate(async ({boxes, bounds}) => {
        const media = document.querySelector('[data-tw-plus-recorder]')!.shadowRoot!.querySelector<HTMLVideoElement | HTMLImageElement>('video,img')!;
        const canvas = document.createElement('canvas');
        canvas.width = bounds.width;
        canvas.height = bounds.height;
        const ctx = canvas.getContext('2d')!;
        if (media instanceof HTMLVideoElement) {
            await new Promise(resolve => {media.onseeked = resolve; media.currentTime = 2;});
            ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
        } else {
            const data = await (await fetch(media.src)).arrayBuffer();
            const decoder = new (window as any).ImageDecoder({type: 'image/gif', data});
            await decoder.tracks.ready;
            const {image} = await decoder.decode({frameIndex: decoder.tracks.selectedTrack.frameCount - 1});
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            image.close();
            decoder.close();
        }
        const count = (data: Uint8ClampedArray, match: (r: number, g: number, b: number) => boolean) => {
            let total = 0;
            for (let i = 0; i < data.length; i += 4) if (match(data[i], data[i + 1], data[i + 2])) total++;
            return total;
        };
        return {
            ink: boxes.map(({x, y, width, height}) =>
                count(ctx.getImageData(x, y, width, height).data, (r, g, b) => Math.max(r, g, b) < 150)),
            invitation: count(ctx.getImageData(0, 0, canvas.width, canvas.height).data, (r, g, b) => r > 200 && g < 60 && b > 200)
        };
    }, {boxes, bounds});
    assert.ok(result.ink.every(pixels => pixels > 25), JSON.stringify(result));
    assert.equal(result.invitation, 0);
    assert.deepEqual(await value(page, 'activity'), [true, false]);
});

test('disposing during capture ends the notice exactly once and does not reopen the panel', async t => {
    const page = await editor(t, '?record=video');
    await record(page);
    await page.waitForFunction(() => (window as any).recorder.recording.active());
    await page.evaluate(() => {
        const {recorder} = window as any;
        recorder.dispose();
        recorder.dispose();
        recorder.open();
    });
    assert.deepEqual(await value(page, 'activity'), [true, false]);
    assert.equal(await page.locator('[data-tw-plus-recorder],[data-tw-plus-recorder-area]').count(), 0);
});

async function project(page: Page, format: 'video' | 'gif') {
    await page.evaluate(format => {
        const w = window as any;
        w.recorder.dispose();
        w.attachProject({
            stage: () => document.querySelector('[data-gui-stage]'),
            confirm(req: any) {
                w.request = req;
                const button = document.createElement('button');
                button.textContent = 'Share stage';
                button.onclick = e => req.approve(e);
                document.body.append(button);
                req.signal.addEventListener('abort', () => button.remove());
            },
            preview(file: any, close: () => void) {
                w.preview = {size: file.blob.size, format: file.extension};
                w.closePreview = close;
            }
        });
        w.project = w.recorder.project;
        w.prepared = w.project.prepare({format, start: {on: 'mark', name: 'from'},
            end: {on: 'mark', name: 'to'}}, new AbortController().signal);
    }, format);
}
for (const format of ['gif', 'video'] as const) test('only project marks control a stage ' + format, async t => {
    const page = await editor(t);
    await project(page, format);
    assert.match(await page.evaluate(() => (window as any).request.notice), /Chat names/);
    assert.equal(await page.evaluate(() => (window as any).project.status().phase), 'requesting');
    await page.getByRole('button', {name: 'Share stage'}).click();
    await page.waitForFunction(() => (window as any).project.status().phase === 'armed');
    await page.evaluate(() => {
        const w = window as any;
        w.tour({type: 'mark', name: 'from'});
        w.project.mark('to');
        w.recorder.open();
    });
    assert.equal(await page.locator('[data-tw-plus-recorder]').count(), 0);
    assert.equal(await page.evaluate(() => (window as any).project.status().phase), 'armed');
    await page.evaluate(() => {
        const w = window as any;
        w.project.mark('from');
        w.project.mark('from');
        w.tour({type: 'mark', name: 'to'});
        w.tour({type: 'stop'});
    });
    await page.waitForFunction(() => (window as any).recorder.recording.active());
    await page.waitForTimeout(800);
    await page.evaluate(() => (window as any).project.mark('to'));
    await page.waitForFunction(() => (window as any).project.status().phase === 'ready');
    const status = await page.evaluate(() => (window as any).project.status());
    const preview = await value(page, 'preview');
    assert.ok(preview.size > 100);
    assert.equal(status.result.format, preview.format);
    assert.equal(status.result.width / status.result.height, 320 / 240);
    assert.deepEqual(Object.keys(status.result).sort(), ['format', 'height', 'seconds', 'width']);
    assert.equal(await page.evaluate(() => (window as any).recorder.recording.active()), false);
    await page.evaluate(() => (window as any).closePreview());
    assert.equal(await page.evaluate(() => (window as any).project.status().phase), 'idle');
});

test('a synthetic approval cannot record the stage', async t => {
    const page = await editor(t);
    await project(page, 'video');
    await page.evaluate(() => (window as any).request.approve(new Event('click')));
    assert.deepEqual(await value(page, 'prepared'), {ok: false, code: 'DENIED'});
    assert.equal(await value(page, 'preview'), undefined);
});

test('losing the stage releases an armed stream without a preview', async t => {
    const page = await editor(t);
    await project(page, 'gif');
    await page.getByRole('button', {name: 'Share stage'}).click();
    await page.waitForFunction(() => (window as any).project.status().phase === 'armed');
    await page.evaluate(() => document.querySelector('[data-gui-stage]')!.remove());
    await page.waitForFunction(() => (window as any).request.signal.aborted);
    assert.equal(await page.evaluate(() => (window as any).project.status().error), 'OTHER_SURFACE');
    assert.equal(await value(page, 'preview'), undefined);
});

test('project blocks ask before capture, report the actual format, and never download automatically', async t => {
    const page = await editor(t);
    const downloads: string[] = [];
    page.on('download', download => downloads.push(download.suggestedFilename()));
    await page.evaluate(() => {
        const w = window as any;
        w.offerBlocks();
        w.prepared = w.blocks.prepareMarks({FORMAT: 'gif', FROM: 'from', TO: 'to'}, w.util);
    });
    const allow = page.getByRole('button', {name: 'Allow stage recording'});
    await allow.evaluate(button => (button as HTMLButtonElement).click());
    assert.equal(await page.evaluate(() => (window as any).blocks.status()), 'requesting');
    assert.deepEqual(await value(page, 'activity'), []);
    await allow.click();
    await page.waitForFunction(() => (window as any).blocks.status() === 'armed');
    await page.evaluate(() => {
        const {blocks} = window as any;
        for (const NAME of ['to', 'from', 'from']) blocks.mark({NAME});
    });
    await page.waitForFunction(() => (window as any).host.recording.active());
    await showChat(page);
    await page.locator('[data-gui-stage]').evaluate(stage => {
        Object.assign((stage as HTMLElement).style, {left: '20px', top: '260px', width: '480px', height: '360px'});
    });
    await page.waitForFunction(() => {
        const stage = document.querySelector('[data-gui-stage]')!.getBoundingClientRect();
        const panel = document.querySelector('[data-tw-plus-project-recorder]')!.shadowRoot!.querySelector('section')!.getBoundingClientRect();
        return panel.left >= stage.right || panel.bottom <= stage.top;
    });
    await page.locator('[data-gui-stage]').getByText('Message', {exact: true}).waitFor();
    await page.waitForTimeout(800);
    await page.evaluate(() => (window as any).blocks.mark({NAME: 'to'}));
    await page.waitForFunction(() => (window as any).blocks.status() === 'ready');
    assert.deepEqual(await value(page, 'activity'), [true, false]);
    assert.equal(await page.getByRole('link', {name: 'Save'}).getAttribute('download'), 'stage.gif');
    assert.deepEqual(downloads, []);
    await page.getByRole('button', {name: 'Close'}).click();
    assert.deepEqual(await page.evaluate(() => {
        const {hats, blocks} = window as any;
        return [blocks.status(), ...hats.map((hat: any) => [hat.op, hat.fields.KIND, blocks.format({}, hat)])];
    }), ['idle', ['twplusrecorder_whenRecording', 'started', ''], ['twplusrecorder_whenRecording', 'ready', 'gif']]);
});

test('tab audio requires separate opt-in and host disposal cancels pending recording setup', async t => {
    const page = await editor(t);
    await page.evaluate(() => {
        const w = window as any;
        w.offerBlocks();
        w.prepared = w.blocks.prepare({FORMAT: 'video', SOUND: 'tab'}, w.util);
    });
    const allow = page.getByRole('button', {name: 'Allow stage recording'});
    assert.ok(await allow.isDisabled());
    await page.getByRole('checkbox').check();
    assert.ok(await allow.isEnabled());
    await page.evaluate(() => (window as any).host.dispose());
    await value(page, 'prepared');
    assert.equal(await allow.count(), 0);
    assert.deepEqual(await value(page, 'activity'), []);
    assert.deepEqual(await value(page, 'hats'), []);
});

test('runtime boundaries clear ready and pending scripts without a VM forwarding the events', async t => {
    const page = await editor(t);
    await page.evaluate(() => {
        const w = window as any;
        w.offerBlocks();
        w.prepared = w.blocks.prepareSeconds({FORMAT: 'gif', SECONDS: 1}, w.util);
    });
    await page.getByRole('button', {name: 'Allow stage recording'}).click();
    await value(page, 'prepared');
    await page.evaluate(() => (window as any).blocks.start({}, (window as any).util));
    await page.waitForFunction(() => (window as any).blocks.status() === 'ready');
    const result = await page.evaluate(async () => {
        const {blocks, runtime, util, recorder, hats, runtimeListeners} = window as any;
        runtime.emit('PROJECT_STOP_ALL');
        const phases = [blocks.status(), blocks.status({}, hats[1])];
        for (const kind of ['PROJECT_START', 'PROJECT_LOADED', 'RUNTIME_DISPOSED']) {
            const prepared = blocks.prepare({FORMAT: 'video'}, util);
            phases.push(blocks.status());
            runtime.emit(kind);
            await prepared;
            phases.push(blocks.status());
        }
        recorder.dispose();
        return [phases, hats.map((h: any) => h.fields.KIND), runtimeListeners.size];
    });
    assert.deepEqual(result, [['idle', 'idle', 'requesting', 'idle', 'requesting', 'idle', 'requesting', 'idle'], ['started', 'ready'], 0]);
    assert.equal(await page.locator('[data-tw-plus-project-recorder]').count(), 0);
});
