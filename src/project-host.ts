// SPDX-License-Identifier: MPL-2.0
import {canRecord, captureElement, RecordError, recordStream, type Recording} from './capture.ts';
import {claim, occupied, projectSession, type SegmentHost} from './project.ts';
import type {RecordFormat} from './options.ts';
import {texts} from './text.ts';
import type {recordingActivity} from './activity.ts';

/** These callbacks belong to the trusted UI, never to a project or an extension. */
export interface ProjectRecordingHost {
    stage(): HTMLElement | null;
    /** Keep the indicator and Stop outside the frame until signal aborts. */
    confirm(request: {
        stage: HTMLElement;
        format: RecordFormat;
        notice: string;
        soundNotice?: string;
        signal: AbortSignal;
        approve(event: Event, tabAudio?: boolean): void;
        stop(): void;
    }): void;
    preview(file: Recording, close: () => void): void;
    events?: SegmentHost['events'];
}

export function projectHost(document: Document, locale: string, ui: ProjectRecordingHost, activity: ReturnType<typeof recordingActivity>) {
    const view = document.defaultView!;
    const t = texts(locale);
    return projectSession({
        now: () => view.performance.now(),
        busy: () => occupied(document),
        supported: () => canRecord(view),
        events: ui.events,
        request: (format, sound, signal, stop, lost) => new Promise<MediaStream>((resolve, reject) => {
            const stage = ui.stage();
            const valid = () => {
                try {
                    if (!stage || stage.ownerDocument !== document || !stage.isConnected || stage !== ui.stage()) return false;
                    const {width, height} = stage.getBoundingClientRect();
                    return width > 0 && height > 0 && view.getComputedStyle(stage).visibility === 'visible';
                } catch {return false;}
            };
            if (!stage || !valid()) return reject(new RecordError('other-surface'));
            const free = claim(document);
            if (!free) return reject(new RecordError('failed'));
            let chosen = false;
            const watch = view.setInterval(() => {
                if (!valid()) lost();
            }, 100);
            signal.addEventListener('abort', () => {
                free();
                view.clearInterval(watch);
                reject(new RecordError('denied'));
            }, {once: true});
            ui.confirm({stage, format, notice: t.privacy, signal, stop,
                ...(sound && {soundNotice: t.tabAudio}),
                approve(event, tabAudio = false) {
                    if (chosen || signal.aborted) return;
                    chosen = true;
                    if (!(event instanceof (view as Window & typeof globalThis).Event) || !event.isTrusted ||
                        event.type !== 'click' || !view.navigator.userActivation?.isActive || (sound && !tabAudio)) {
                        reject(new RecordError('denied'));
                        return;
                    }
                    if (!valid()) return reject(new RecordError('other-surface'));
                    void captureElement(stage, sound, signal).then(stream => {
                        if (signal.aborted || !valid()) {
                            stream.getTracks().forEach(track => track.stop());
                            return reject(new RecordError('other-surface'));
                        }
                        resolve(stream);
                    }, reject);
                }});
        }),
        async record(stream, format, sound, seconds, signal) {
            const stop = () => activity.stop(signal);
            signal.addEventListener('abort', stop, {once: true});
            try {
                return await recordStream(document, stream, {
                    format, sound, start: {on: 'now'}, end: {on: 'seconds', seconds}
                }, {signal, started: () => activity.start(signal)});
            } finally {signal.removeEventListener('abort', stop); stop();}
        },
        preview: (file, close) => ui.preview(file, close)
    });
}
