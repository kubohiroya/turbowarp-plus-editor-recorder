// SPDX-License-Identifier: MPL-2.0
import {registrationFor} from './extension.ts';
import {projectControls} from './project-ui.ts';
import {projectHost, type ProjectRecordingHost} from './project-host.ts';
import {claim, type ProjectRecorder} from './project.ts';
import {recordingActivity, type RecordingActivity} from './activity.ts';
import {canRecord, captureElement, RecordError, recordStream, type Recording} from './capture.ts';
import {fitArea, longest, readRecordRequest, type Area, type RecordEnd, type RecordOptions, type RecordStart} from './options.ts';
import {problemText, texts} from './text.ts';

export {RECORDER_EXTENSION_ID, createRecorderExtensionClass, registerProjectRecorder} from './extension.ts';
export type {ProjectRecorder, RecordingPlan} from './project.ts';
export type {ProjectRecordingHost} from './project-host.ts';
export {readRecordRequest, type Area, type RecordEnd, type RecordOptions, type RecordStart} from './options.ts';
export type {RecordingActivity} from './activity.ts';
export {canRecord, type Recording} from './capture.ts';

interface Control {update(state: {visible?: boolean; expanded?: boolean}): void; focus(): void; dispose(): void}
interface Lifecycle {
    on(event: string, listener: () => void): unknown;
    off?(event: string, listener: () => void): unknown;
    removeListener?(event: string, listener: () => void): unknown;
}
export interface RecorderPorts {
    document: Document;
    locale?: string;
    project?: ProjectRecordingHost;
    /** The editor's menu bar controls. */
    controls?: {addButton(options: {id: string; label: string; icon: string; onClick(): void}): Control};
    /** The menu bar drops its controls when a project loads. */
    vm?: Lifecycle & {runtime?: Lifecycle};
}
export interface RecorderHandle {readonly project?: ProjectRecorder; readonly recording: RecordingActivity; open(): void; dispose(): void}

const css = `
:host{all:initial}
*{box-sizing:border-box}
[popover]{position:fixed;inset:auto;margin:0;border:0;padding:0;overflow:visible;color:#1f2937;font:14px/1.6 system-ui,sans-serif}
.frame{background:transparent;pointer-events:none;outline:3px dashed #d92d20;outline-offset:2px}
.frame.on{outline-style:solid}
.move,.size{position:absolute;pointer-events:auto;border:0;background:#d92d20;color:#fff;font:inherit;touch-action:none}
.move{left:50%;top:6px;transform:translateX(-50%);padding:2px 14px;border-radius:14px;cursor:move;white-space:nowrap}
.size{right:0;bottom:0;width:26px;height:26px;border-radius:8px 0 0;cursor:nwse-resize}
.on .move,.on .size{display:none}
.panel,.live{background:#fff;border-radius:10px}
.panel{box-shadow:0 4px 24px #0005;right:12px;bottom:12px;width:330px;max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);overflow:auto;padding:14px 16px}
h2{font-size:16px;margin:0 0 8px;padding-right:30px}
.close{position:absolute;right:8px;top:8px;width:32px;height:32px;border:0;background:none;font-size:20px;cursor:pointer;color:inherit}
.row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px}
.row>label:first-child,.row>span:first-child{width:100%;font-weight:600}
fieldset{border:0;margin:0 0 10px;padding:0}legend{font-weight:600;padding:0}fieldset label{margin-right:14px}
button,select,input{font:inherit;color:inherit}
select,input[type=number]{padding:4px 6px;border:1px solid #667085;border-radius:6px;background:#fff}
select{flex:1;min-width:0}input[type=number]{width:80px}
.plain,.main{border-radius:6px;padding:5px 12px;cursor:pointer;border:1px solid #667085;background:#fff;text-decoration:none;display:inline-block}
.main{background:#b42318;border-color:#b42318;color:#fff;font-weight:600}
.save{background:#175cd3;border-color:#175cd3}
button:focus-visible,select:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #2e90fa;outline-offset:2px}
p{margin:0 0 10px}.note{font-size:12px;color:#475467}.error{color:#b42318;font-weight:600}.error:empty{display:none}
video,img{display:block;max-width:100%;max-height:40vh;margin:0 0 8px;background:#eee}
.panel.left{left:12px;right:auto}
/* No shadow: it would reach into the recording. */
.live{border:1px solid #667085;padding:6px 10px}
.live:popover-open{display:flex;gap:10px;align-items:center}
[hidden]{display:none!important}
`;
const liveSize = {width: 210, height: 46};

/** Places of the editor that can be framed with one press. */
const places = {
    stage: (document: Document) => document.querySelector('[data-gui-stage]'),
    code: (document: Document) => [...document.querySelectorAll('.injectionDiv')].find(item => item.getClientRects().length > 0)
};

/** Pages whose link has done its work. The editor attaches again, for example after a language change. */
const answered = new WeakSet<Document>();

/**
 * Adds the recorder to the editor. Nothing is captured until the reader presses the button and allows
 * it in the browser. A `record` link only opens the panel with its settings.
 */
export function attachRecorder({document, locale = 'en', controls, vm, project}: RecorderPorts): RecorderHandle {
    const activity = recordingActivity();
    const view = document.defaultView!;
    // A document without a window has no screen to record.
    if (!view?.location) return {recording: activity.recording, open() {}, dispose: activity.dispose};
    const registration = vm && registrationFor(vm);
    const panel = registration && !project ? projectControls(document, locale, registration.events) : undefined;
    project ??= panel?.ui;
    const session = project && projectHost(document, locale, project, activity);
    const connection = session && registration?.attach(session.api, activity.recording, session.dispose);
    const reset = () => {session?.reset(); connection?.reset();};
    // Scratch VM only forwards PROJECT_START. The runtime emits all four boundaries.
    const lifecycle = vm?.runtime?.on ? vm.runtime : vm;
    const resets = ['PROJECT_STOP_ALL', 'PROJECT_START', 'PROJECT_LOADED', 'RUNTIME_DISPOSED'];
    if (session) {
        for (const event of resets) lifecycle?.on(event, reset);
        view.addEventListener('pagehide', reset);
    }
    const pageURL = view.location.href;
    const t = texts(locale);
    const request = answered.has(document) ? undefined : readRecordRequest(pageURL);
    const usable = canRecord(view);
    const pageQuery = new URL(pageURL).searchParams;
    const hasTour = pageQuery.has('tour') || pageQuery.has('tour_url');
    let control: Control | undefined;
    let close: (() => void) | undefined;
    let disposed = false;

    // A tour of a recording link waits for the reader's click and the browser's permission.
    let releaseTour = () => {};
    const hold = (event: Event) => (event as CustomEvent<{wait?(until: Promise<void>): void}>).detail?.wait?.(tourMayStart);
    const tourMayStart = new Promise<void>(resolve => {releaseTour = resolve;});
    const holding = !!request && usable && hasTour;
    if (holding) document.addEventListener('tw-plus-tour-ready', hold);

    const open = () => {
        if (disposed || close) return;
        const release = claim(document);
        if (!release) {releaseTour(); return;}
        const host = document.createElement('div');
        host.dataset.twPlusRecorder = '';
        const root = host.attachShadow({mode: 'open'});
        // Typing in the panel must not run the editor's shortcuts or the project's key blocks.
        for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, event => event.stopPropagation());
        const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '', parent?: Element) => {
            const element = document.createElement(tag);
            if (className) element.className = className;
            if (text) element.textContent = text;
            parent?.append(element);
            return element;
        };
        const style = make('style', '', css);
        const frame = make('div', 'frame'), panel = make('section', 'panel'), live = make('div', 'live');
        for (const item of [frame, panel, live]) item.setAttribute('popover', 'manual');
        panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', t.title);
        root.append(style, frame, panel, live);
        document.body.append(host);
        // A modal dialog makes the rest of the page inert, so the panel works only inside it. Closing it may remove the panel too.
        let shown: HTMLElement[] = [];
        const settle = () => {
            // Removed from the page, the parts are already closed. Reopen those that were open before that.
            if (host.isConnected) shown = [frame, panel, live].filter(item => item.matches(':popover-open'));
            const home = [...document.querySelectorAll('dialog[open]')].filter(dialog => dialog.matches(':modal')).pop() || document.body;
            if (host.parentNode === home) return;
            const focused = root.activeElement as HTMLElement | null;
            home.append(host);
            for (const item of shown) {if (item.matches(':popover-open')) item.hidePopover(); item.showPopover();}
            focused?.focus();
        };
        const settling = view.setInterval(settle, 100);

        // Cropping follows an element of the page itself, so the frame around it stays outside the recording.
        const target = make('div');
        target.style.cssText = 'position:fixed;pointer-events:none;isolation:isolate;transform-style:flat;';
        target.dataset.twPlusRecorderArea = '';
        let area: Area = {left: 0, top: 0, width: 0, height: 0};
        const screen = () => ({width: document.documentElement.clientWidth, height: document.documentElement.clientHeight});
        const place = (next: Area) => {
            area = fitArea(next, screen());
            for (const item of [target, frame]) Object.assign(item.style, {left: area.left + 'px', top: area.top + 'px',
                width: area.width + 'px', height: area.height + 'px'});
        };
        /** The visible part of an element. A closed run view keeps its size behind the editor. */
        const box = (element?: Element | null): Area | undefined => {
            const rect = element?.getBoundingClientRect(), {width, height} = screen();
            if (!element || !rect) return;
            const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
            const area = {left, top, width: Math.min(width, rect.right) - left, height: Math.min(height, rect.bottom) - top};
            if (area.width <= 0 || area.height <= 0) return;
            const seen = document.elementsFromPoint(left + area.width / 2, top + area.height / 2).find(item => item !== host && item !== target);
            // Its controls may lie over it, beside it in the page.
            return seen && (element.parentElement || element).contains(seen) ? area : undefined;
        };
        let running: AbortController | undefined;
        /** Leave the frame's handles free where there is room. */
        const dodge = () => panel.classList.toggle('left', area.left + area.width > screen().width - 350 && area.left >= 350);
        const whole = () => ({left: 0, top: 0, ...screen()});

        let address = '';
        const forget = () => {if (address) view.URL.revokeObjectURL(address); address = '';};
        const resized = () => place(area);
        const closePanel = close = () => {
            close = undefined;
            release();
            if (running) {
                running.abort();
                activity.stop(running.signal);
            }
            forget(); releaseTour();
            view.removeEventListener('resize', resized); view.clearInterval(settling);
            host.remove(); target.remove();
            control?.update({expanded: false}); control?.focus();
        };
        const heading = () => {
            panel.replaceChildren();
            make('h2', '', t.title, panel);
            const button = make('button', 'close', '×', panel);
            button.setAttribute('aria-label', t.close); button.onclick = () => {answered.add(document); close?.();};
            return button;
        };
        if (!usable) {
            const button = heading();
            make('p', '', problemText('unsupported', locale), panel);
            panel.showPopover(); button.focus();
            return;
        }
        document.body.append(target);
        frame.showPopover();
        // A tour happens all over the editor. Otherwise start from the stage, which a link may open before it exists.
        const first = request?.area || (holding ? whole() : box(places.stage(document)));
        place(first || box(places.code(document)) || whole());
        if (!first) {
            const initial = area;
            const waiting = view.setInterval(() => {
                const stage = box(places.stage(document));
                if (close !== closePanel || running || area !== initial) view.clearInterval(waiting);
                else if (stage) {view.clearInterval(waiting); place(stage); dodge();}
            }, 200);
        }
        view.addEventListener('resize', resized);

        const drag = (handle: HTMLElement, change: (from: Area, x: number, y: number) => Area) => {
            handle.onpointerdown = event => {
                event.preventDefault(); handle.focus();
                handle.setPointerCapture(event.pointerId);
                const from = area, {clientX, clientY} = event;
                handle.onpointermove = move => place(change(from, move.clientX - clientX, move.clientY - clientY));
                handle.onpointerup = handle.onpointercancel = () => {handle.onpointermove = null; dodge();};
            };
            handle.onkeydown = event => {
                const step = event.shiftKey ? 1 : 10;
                const by = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[event.key];
                if (!by) return;
                event.preventDefault(); place(change(area, by[0]!, by[1]!));
            };
        };
        const move = make('button', 'move', t.move, frame), size = make('button', 'size', '', frame);
        size.setAttribute('aria-label', t.resize); size.title = t.resize;
        drag(move, (from, x, y) => ({...from, left: from.left + x, top: from.top + y}));
        drag(size, (from, x, y) => ({...from, width: Math.min(from.width + x, screen().width - from.left),
            height: Math.min(from.height + y, screen().height - from.top)}));

        let options: RecordOptions = request || {format: 'video', start: {on: 'now'}, end: {on: 'stop'}, sound: false};
        // Only the first recording can follow the tour that is waiting. It does not play twice.
        let tourAhead = holding;

        const setup = (problem = '') => {
            forget();
            const button = heading();
            frame.classList.remove('on');
            // The frame is shown first, so that it lies under the panel.
            if (panel.matches(':popover-open')) panel.hidePopover();
            if (!frame.matches(':popover-open')) frame.showPopover();
            panel.showPopover(); dodge();
            if (!tourAhead) options = {...options, start: {on: 'now'}, end: options.end.on === 'seconds' ? options.end : {on: 'stop'}};

            const error = make('p', 'error', problem);
            error.setAttribute('role', 'alert');
            const areas = make('div', 'row', '', panel);
            make('span', '', t.area, areas);
            for (const [label, find] of [[t.stage, () => box(places.stage(document))], [t.code, () => box(places.code(document))], [t.page, whole]] as const) {
                make('button', 'plain', label, areas).onclick = () => {const found = find(); error.textContent = found ? '' : t.unseen; if (found) {place(found); dodge();}};
            }
            const formats = make('fieldset', '', '', panel);
            make('legend', '', t.format, formats);
            const limit = make('span', 'note');
            for (const format of ['video', 'gif'] as const) {
                const label = make('label', '', '', formats), input = make('input', '', '', label);
                input.type = 'radio'; input.name = 'format'; input.checked = options.format === format;
                label.append(' ' + t[format]);
                input.onchange = () => {options = {...options, format}; refresh();};
            }
            formats.append(limit);

            const choose = <T extends RecordStart | RecordEnd>(label: string, current: T, list: [T, string][], pick: (value: T) => void) => {
                const row = make('div', 'row', '', panel), caption = make('label', '', label, row), select = make('select', '', '', row);
                select.id = 'choice-' + label; caption.htmlFor = select.id;
                list.forEach(([value, text], index) => {
                    const option = make('option', '', text, select);
                    option.value = String(index); option.selected = JSON.stringify(value) === JSON.stringify(current) || (value.on === 'seconds' && current.on === 'seconds');
                });
                select.onchange = () => {pick(list[Number(select.value)]![0]); refresh();};
                return row;
            };
            const startMark = options.start.on === 'mark' ? options.start : undefined, endMark = options.end.on === 'mark' ? options.end : undefined;
            if (tourAhead) choose<RecordStart>(t.start, options.start, [[{on: 'tour'}, t.tourStart],
                ...(startMark ? [[startMark, t.mark(startMark.name)] as [RecordStart, string]] : []), [{on: 'now'}, t.now]], start => {options = {...options, start};});
            const amount = make('input');
            amount.type = 'number'; amount.min = '1'; amount.step = '1'; amount.setAttribute('aria-label', t.secondsLabel);
            amount.value = String(options.end.on === 'seconds' ? options.end.seconds : 10);
            const chosenSeconds = () => Math.max(1, Math.min(longest[options.format], Number(amount.value) || 10));
            const ends = choose<RecordEnd>(t.end, options.end, [[{on: 'stop'}, t.manual], [{on: 'seconds', seconds: 0}, t.seconds],
                ...(tourAhead ? [[{on: 'tour'}, t.tourEnd] as [RecordEnd, string]] : []),
                ...(endMark ? [[endMark, t.mark(endMark.name)] as [RecordEnd, string]] : [])], end => {options = {...options, end};});
            ends.append(amount);

            const sounds = make('p', '', '', panel), soundLabel = make('label', '', '', sounds), sound = make('input', '', '', soundLabel);
            sound.type = 'checkbox'; sound.checked = options.sound; soundLabel.append(' ' + t.sound);
            sound.onchange = () => {options = {...options, sound: sound.checked};};
            const refresh = () => {
                amount.hidden = options.end.on !== 'seconds'; amount.max = String(longest[options.format]);
                sounds.hidden = options.format === 'gif'; limit.textContent = t.limit(longest[options.format]);
            };
            refresh();
            make('p', 'note', t.privacy, panel);
            panel.append(error);
            const actions = make('div', 'row', '', panel);
            const start = make('button', 'main', t.record, actions);
            start.onclick = () => {
                start.disabled = true;
                if (options.end.on === 'seconds') options = {...options, end: {on: 'seconds', seconds: chosenSeconds()}};
                void record(options);
            };
            if (hasTour && !tourAhead) {
                const url = new URL(view.location.href);
                url.searchParams.set('record', options.format);
                const again = make('p', 'note', '', panel), link = make('a', '', t.tour, again);
                link.href = url.href; again.append(' ' + t.tourNote);
            }
            (problem ? start : button).focus();
        };

        /** The Stop button goes where the recording cannot see it. */
        const outside = () => {
            const {width, height} = screen(), gap = 8;
            const middle = Math.max(gap, Math.min(area.left, width - liveSize.width - gap));
            const level = Math.max(gap, Math.min(area.top, height - liveSize.height - gap));
            if (area.top + area.height + liveSize.height + gap * 2 <= height) return {left: middle, top: area.top + area.height + gap};
            if (area.top >= liveSize.height + gap * 2) return {left: middle, top: area.top - liveSize.height - gap};
            if (area.left + area.width + liveSize.width + gap * 2 <= width) return {left: area.left + area.width + gap, top: level};
            if (area.left >= liveSize.width + gap * 2) return {left: area.left - liveSize.width - gap, top: level};
        };
        const record = async (chosen: RecordOptions) => {
            answered.add(document);
            const abort = running = new AbortController();
            const followsTour = chosen.start.on !== 'now' || chosen.end.on === 'tour' || chosen.end.on === 'mark';
            const spot = outside();
            let clock = 0;
            try {
                if (!spot) {
                    // Say it before the browser's own dialog, which then stays in front.
                    const note = panel.querySelector('.error')!;
                    note.textContent = t.whole;
                }
                const stream = await captureElement(target, chosen.sound && chosen.format === 'video');
                if (abort.signal.aborted) {stream.getTracks().forEach(track => track.stop()); return;}
                panel.hidePopover(); frame.classList.add('on');
                live.replaceChildren();
                const status = make('span', '', t.waiting, live), stop = make('button', 'main', t.stop, live);
                status.setAttribute('role', 'status');
                stop.onclick = () => abort.abort();
                if (spot) {
                    Object.assign(live.style, {left: spot.left + 'px', top: spot.top + 'px'});
                    live.showPopover();
                }
                // Let the browser draw the page without the panel first.
                await new Promise(resolve => view.setTimeout(resolve, 250));
                const recording = await recordStream(document, stream, chosen, {signal: abort.signal,
                    armed: () => {if (followsTour) {releaseTour(); tourAhead = false;}},
                    started: () => {
                        activity.start(abort.signal);
                        const from = Date.now(), show = () => {status.textContent = `${Math.floor((Date.now() - from) / 1000)}s`;};
                        show(); status.removeAttribute('role'); clock = view.setInterval(show, 250);
                    }});
                if (close !== closePanel) return;
                if (recording) done(recording); else setup();
            } catch (error) {
                if (close !== closePanel) return;
                const problem = error instanceof RecordError ? error.problem : 'failed';
                if (problem === 'failed') console.error(error);
                setup(problemText(problem, locale));
            } finally {
                activity.stop(abort.signal);
                view.clearInterval(clock);
                if (running === abort) running = undefined;
                if (close === closePanel) {
                    if (live.matches(':popover-open')) live.hidePopover();
                    if (!panel.matches(':popover-open')) panel.showPopover();
                }
            }
        };
        const done = ({blob, extension, width, height, seconds}: Recording) => {
            heading();
            if (frame.matches(':popover-open')) frame.hidePopover();
            address = view.URL.createObjectURL(blob);
            make('p', '', t.result, panel).setAttribute('role', 'status');
            if (extension === 'gif') {const image = make('img', '', '', panel); image.alt = t.result; image.src = address;}
            else {const video = make('video', '', '', panel); video.controls = true; video.loop = true; video.src = address;}
            make('p', 'note', t.size(width, height, Math.round(seconds * 10) / 10, (blob.size / 1e6).toFixed(1)), panel);
            const actions = make('div', 'row', '', panel), save = make('a', 'main save', t.save, actions);
            const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
            save.href = address; save.download = `turbowarp-plus-${stamp}.${extension}`;
            make('button', 'plain', t.again, actions).onclick = () => setup();
            panel.showPopover(); save.focus();
        };
        setup();
        control?.update({expanded: true});
    };

    const addControl = () => {
        control = controls?.addButton({id: 'plus-recorder', label: t.open, icon: '🎬', onClick: () => {if (close) {answered.add(document); close();} else open();}});
        control?.update({visible: true, expanded: !!close});
    };
    if (usable && controls) {addControl(); vm?.on('PROJECT_LOADED', addControl);}
    if (request) {
        if (document.body) open(); else document.addEventListener('DOMContentLoaded', open, {once: true});
    }
    return {
        recording: activity.recording,
        ...(session && {project: session.api}),
        open,
        dispose() {
            if (disposed) return;
            disposed = true;
            if (session) {
                for (const event of resets) (lifecycle?.off || lifecycle?.removeListener)?.call(lifecycle, event, reset);
                view.removeEventListener('pagehide', reset);
                connection?.detach();
                session.dispose();
                panel?.dispose();
            }
            activity.dispose();
            close?.(); releaseTour();
            document.removeEventListener('tw-plus-tour-ready', hold);
            document.removeEventListener('DOMContentLoaded', open);
            (vm?.off || vm?.removeListener)?.call(vm, 'PROJECT_LOADED', addControl);
            control?.dispose();
        }
    };
}
