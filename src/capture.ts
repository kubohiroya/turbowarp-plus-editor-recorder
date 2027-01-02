// SPDX-License-Identifier: MPL-2.0
import {createGif} from './gif.ts';
import {RecordError, limitSeconds, outputSize, type RecordEnd, type RecordOptions, type RecordStart} from './options.ts';

interface CropTargetClass {fromElement(element: Element): Promise<unknown>}
interface CroppableTrack extends MediaStreamTrack {cropTo?(target: unknown): Promise<void>}
type RecorderWindow = Window & typeof globalThis & {CropTarget?: CropTargetClass};

export {RecordError, type RecordProblem} from './options.ts';
export interface Recording {blob: Blob; extension: 'mp4' | 'webm' | 'gif'; width: number; height: number; seconds: number}

/** Only browsers that can crop a tab to an element. Others would record a whole window or screen. */
export const canRecord = (view: Window) => !!(view as RecorderWindow).CropTarget && !!view.navigator.mediaDevices?.getDisplayMedia &&
    typeof (view as RecorderWindow).MediaRecorder === 'function';

function videoType(view: RecorderWindow, width: number, height: number, sound: boolean) {
    const avc = width * height <= 1280 * 720 ? 'avc1.42E01F' : 'avc1.640032';
    return [`video/mp4;codecs=${avc}${sound ? ',mp4a.40.2' : ''}`, `video/mp4;codecs=${avc}${sound ? ',opus' : ''}`,
        `video/webm;codecs=vp9${sound ? ',opus' : ''}`, 'video/webm'].find(type => view.MediaRecorder.isTypeSupported(type));
}

/** Asks the browser for this tab, cropped to `element`. Call it from the reader's click. */
export async function captureElement(element: HTMLElement, sound: boolean, signal?: AbortSignal) {
    const view = element.ownerDocument.defaultView as RecorderWindow;
    if (!canRecord(view)) throw new RecordError('unsupported');
    let stream: MediaStream;
    try {
        // These options are newer than TypeScript's list.
        stream = await view.navigator.mediaDevices.getDisplayMedia({video: {frameRate: 30}, audio: sound,
            preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude'} as DisplayMediaStreamOptions);
    } catch (error) {
        throw new RecordError((error as Error)?.name === 'NotAllowedError' ? 'denied' : 'failed', error);
    }
    const track = stream.getVideoTracks()[0] as CroppableTrack;
    const cancel = () => stream.getTracks().forEach(item => item.stop());
    signal?.addEventListener('abort', cancel, {once: true});
    try {
        // This also proves that the reader picked this tab. Another tab, window or screen cannot be cropped to our element.
        if (signal?.aborted || !track.cropTo) throw new Error('No region capture');
        await track.cropTo(await view.CropTarget!.fromElement(element));
    } catch (error) {
        stream.getTracks().forEach(item => item.stop());
        throw new RecordError('other-surface', error);
    } finally {signal?.removeEventListener('abort', cancel);}
    return stream;
}

const matches = (condition: RecordStart | RecordEnd, detail: {type?: string; name?: string}, edge: 'start' | 'end') =>
    condition.on === 'tour' ? detail.type === edge : condition.on === 'mark' && detail.type === 'mark' && detail.name === condition.name;

export interface RecordPorts {
    /** The start condition is being waited for, so a waiting tour may begin. */
    armed?(): void;
    started?(): void;
    signal: AbortSignal;
}

/** Records from the start condition to the end condition, the time limit or `signal`. Aborting before the start returns nothing. */
export async function recordStream(document: Document, stream: MediaStream, options: RecordOptions, ports: RecordPorts): Promise<Recording | undefined> {
    const view = document.defaultView as RecorderWindow;
    const {signal} = ports;
    const track = stream.getVideoTracks()[0]!;
    const video = document.createElement('video');
    video.muted = true; video.srcObject = stream;
    let frame = 0;
    let unlisten = () => {};
    try {
        await video.play();
        const size = outputSize(video.videoWidth, video.videoHeight, options.format === 'gif' ? 640 : 1280);
        const canvas = document.createElement('canvas');
        canvas.width = size.width; canvas.height = size.height;
        const context = canvas.getContext('2d', {willReadFrequently: options.format === 'gif'})!;
        context.imageSmoothingQuality = 'high';
        const paint = () => context.drawImage(video, 0, 0, size.width, size.height);
        paint();

        let begin!: () => void, end!: () => void;
        const begun = new Promise<void>(resolve => {begin = resolve;}), ended = new Promise<void>(resolve => {end = resolve;});
        let running = false;
        const follow = (event: Event) => {
            const detail = (event as CustomEvent).detail || {};
            if (!running) {
                if (matches(options.start, detail, 'start')) {running = true; begin();}
            // A tour that stops early never reaches its end or a later mark.
            } else if (matches(options.end, detail, 'end') || ((options.end.on === 'tour' || options.end.on === 'mark') &&
                ['end', 'stop', 'error'].includes(detail.type))) end();
        };
        const stop = () => {begin(); end();};
        if (options.start.on !== 'now' || options.end.on === 'tour' || options.end.on === 'mark') {
            document.addEventListener('tw-plus-tour', follow);
        }
        signal.addEventListener('abort', stop, {once: true});
        // The browser's own "Stop sharing" button.
        track.addEventListener('ended', stop, {once: true});
        unlisten = () => {
            document.removeEventListener('tw-plus-tour', follow); signal.removeEventListener('abort', stop); track.removeEventListener('ended', stop);
        };
        if (signal.aborted) return;
        if (options.start.on === 'now') {running = true; begin();}
        ports.armed?.();
        await begun;
        if (!running) return;

        const from = view.performance.now();
        const timer = view.setTimeout(end, limitSeconds(options.format, options.end) * 1000);
        const seconds = () => (view.performance.now() - from) / 1000;
        try {
            if (options.format === 'gif') {
                const gif = createGif(size.width, size.height);
                let last = -Infinity;
                const sample = () => {
                    const now = view.performance.now();
                    if (now - last >= 95) {
                        last = now; paint();
                        gif.add(context.getImageData(0, 0, size.width, size.height).data, now);
                    }
                    frame = view.requestAnimationFrame(sample);
                };
                sample(); ports.started?.();
                await ended;
                return {blob: gif.finish(view.performance.now()), extension: 'gif', ...size, seconds: seconds()};
            }
            const output = canvas.captureStream(30);
            const sounds = options.sound ? stream.getAudioTracks() : [];
            for (const item of sounds) output.addTrack(item);
            const type = videoType(view, size.width, size.height, sounds.length > 0);
            if (!type) throw new RecordError('unsupported');
            const recorder = new view.MediaRecorder(output, {mimeType: type,
                videoBitsPerSecond: Math.max(2.5e6, Math.min(8e6, size.width * size.height * 6))});
            const data: Blob[] = [];
            recorder.ondataavailable = event => {if (event.data.size) data.push(event.data);};
            const closed = new Promise<void>((resolve, reject) => {
                recorder.onstop = () => resolve();
                recorder.onerror = event => reject(new RecordError('failed', event));
            });
            closed.catch(() => {});
            // Repaint even when nothing moves. Otherwise a still ending is missing from the file.
            const draw = () => {paint(); frame = view.requestAnimationFrame(draw);};
            draw(); recorder.start(1000); ports.started?.();
            await Promise.race([ended, closed]);
            const length = seconds();
            if (recorder.state !== 'inactive') recorder.stop();
            await closed;
            const extension = type.startsWith('video/mp4') ? 'mp4' : 'webm';
            return {blob: new Blob(data, {type: 'video/' + extension}), extension, ...size, seconds: length};
        } finally {view.clearTimeout(timer);}
    } catch (error) {
        throw error instanceof RecordError ? error : new RecordError('failed', error);
    } finally {
        unlisten();
        view.cancelAnimationFrame(frame);
        video.srcObject = null;
        stream.getTracks().forEach(item => item.stop());
    }
}
