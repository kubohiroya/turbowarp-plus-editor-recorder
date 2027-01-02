// SPDX-License-Identifier: MPL-2.0
import {RecordError, longest, type RecordFormat} from './options.ts';
import type {Recording} from './capture.ts';

type Phase = 'idle' | 'requesting' | 'armed' | 'recording' | 'finishing' | 'ready';
type Kind = 'started' | 'ready' | 'failed';
type Result<T> = {ok: true; value: T} | {ok: false; code: string};
type Mark = string | {symbolId: string};
type Marker = {on: 'mark'; name: Mark};
export interface RecordingPlan {
    format: RecordFormat;
    sound?: boolean;
    start: {on: 'command'} | Marker;
    end: {on: 'stop'} | {on: 'seconds'; seconds: number} | Marker;
}
type Summary = Readonly<Pick<Recording, 'seconds' | 'width' | 'height'> & {format: Recording['extension']}>;
type Status = Readonly<{phase: Phase; elapsed: number; result?: Summary; error?: string}>;
type Delivery = Readonly<{accepted: number; full: number; unavailable: number}>;
type EventRef = {symbolId: string};
interface EventPort {
    bind(source: object, event: EventRef): Result<() => void>;
    tryEmit(source: object, data: unknown): Delivery;
}

export interface ProjectRecorder {
    supported(format: RecordFormat): boolean;
    prepare(plan: RecordingPlan, signal: AbortSignal): Promise<Result<void>>;
    start(): Result<void>;
    mark(name: Mark): void;
    stop(): Promise<Result<Summary>>;
    cancel(): void;
    status(): Status;
    subscribe(listener: (phase: Phase, error?: string) => void): () => void;
    bindRecording(kind: Kind, event: EventRef): Result<() => void>;
}

export interface SegmentHost {
    supported(): boolean;
    busy(): boolean;
    /** Only a host can accept a request, keep the sharing indicator visible or own the preview. */
    request(format: RecordFormat, sound: boolean, signal: AbortSignal, stop: () => void, lost: () => void): Promise<MediaStream>;
    record(stream: MediaStream, format: RecordFormat, sound: boolean, seconds: number,
        stop: AbortSignal): Promise<Recording | undefined>;
    preview(file: Recording, close: () => void): void;
    events?: EventPort;
    now(): number;
}

const success = <T>(value: T) => ({ok: true as const, value});
const failure = (code: string) => ({ok: false as const, code});
function key(name: Mark) {
    if (typeof name === 'string') {
        const text = name.trim();
        if (text && [...text].length <= 100) return 'name:' + text;
    } else if (typeof name?.symbolId === 'string' && name.symbolId) return 'id:' + name.symbolId;
}
function parse(plan: RecordingPlan) {
    const {format, start, end, sound = false} = plan;
    if ((format !== 'video' && format !== 'gif') || typeof sound !== 'boolean' || (format === 'gif' && sound)) return;
    const from = start?.on === 'command' ? null : start?.on === 'mark' ? key(start.name) : undefined;
    const until = end?.on === 'stop' || end?.on === 'seconds' ? null : end?.on === 'mark' ? key(end.name) : undefined;
    if (from === undefined || until === undefined || (from && from === until)) return;
    const seconds = end.on === 'seconds' ? end.seconds : longest[format];
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > longest[format]) return;
    return {format, sound, seconds, from, until};
}
function wait<T>() {
    let resolve!: (result: Result<T>) => void;
    const promise = new Promise<Result<T>>(r => {resolve = r;});
    return {promise, resolve};
}
function session(plan: NonNullable<ReturnType<typeof parse>>) {
    return {plan, abort: new AbortController(), stop: new AbortController(), prepared: wait<void>(), finished: wait<Summary>(),
        stream: undefined as MediaStream | undefined, began: 0, elapsed: 0};
}
type Session = ReturnType<typeof session>;
const release = (stream?: MediaStream) => stream?.getTracks().forEach(track => track.stop());

/** One per VM. No file, track, user decision or DOM node enters the project-facing interface. */
export function projectSession(host: SegmentHost) {
    let phase: Phase = 'idle', current: Session | undefined, result: Summary | undefined, error: string | undefined;
    let disposed = false;
    let delivery: Delivery | undefined;
    const listeners = new Set<(phase: Phase, error?: string) => void>();
    const bindings = new Map<Kind, Map<string, () => void>>();
    const sources = {started: {}, ready: {}, failed: {}};
    const status = (): Status => Object.freeze({phase, elapsed: result?.seconds ?? (current ?
        phase === 'recording' ? (host.now() - current.began) / 1000 : current.elapsed : 0),
        ...(result && {result}), ...(error && {error})});
    const announce = (next: Phase, reason?: string) => {
        phase = next;
        error = reason;
        const kind = reason ? 'failed' : next === 'recording' ? 'started' : next === 'ready' ? 'ready' : undefined;
        if (kind && host.events && bindings.get(kind)?.size) {
            try {delivery = host.events.tryEmit(sources[kind], status());}
            catch {delivery = {accepted: 0, full: 0, unavailable: 1};}
        }
        const active = current;
        for (const fn of [...listeners]) {
            if (current !== active || phase !== next) break;
            if (listeners.has(fn)) try {Promise.resolve(fn(next, reason)).catch(() => {});} catch {}
        }
    };
    const cleanup = (s: Session) => {
        current = undefined;
        s.stop.abort();
        s.abort.abort();
        release(s.stream);
    };
    const fail = (s: Session, code: string, silent = false) => {
        if (s !== current) return;
        cleanup(s);
        s.prepared.resolve(failure(code));
        s.finished.resolve(failure(code));
        if (silent) phase = 'idle';
        else announce('idle', code);
    };
    const deadline = (s: Session, ms: number, expected: Phase) => {
        const timer = setTimeout(() => {if (phase === expected) fail(s, 'TIMEOUT');}, ms);
        s.abort.signal.addEventListener('abort', () => clearTimeout(timer), {once: true});
    };
    const finish = (s: Session) => {
        if (s === current && phase === 'recording') {
            s.elapsed = status().elapsed;
            deadline(s, 30000, 'finishing');
            announce('finishing');
            s.stop.abort();
        }
        return s.finished.promise;
    };
    const begin = (s: Session) => {
        const {format, sound, seconds} = s.plan;
        s.began = host.now();
        deadline(s, (seconds + 30) * 1000, 'recording');
        announce('recording');
        if (current !== s) return failure('CANCELLED');
        const encode = async () => {
            try {
                const file = await host.record(s.stream!, format, sound, seconds, s.stop.signal);
                if (current !== s) return;
                if (!file?.blob.size || !(file.seconds > 0)) return fail(s, 'EMPTY');
                if (phase === 'recording') void finish(s);
                if (current !== s) return;
                const summary = Object.freeze({format: file.extension, width: file.width, height: file.height, seconds: file.seconds});
                let closed = false;
                const close = () => {
                    closed = true;
                    if (result === summary) {result = undefined; announce('idle');}
                };
                host.preview(file, close);
                if (current !== s) return;
                cleanup(s);
                result = summary;
                s.finished.resolve(success(summary));
                announce('ready');
                if (closed) close();
            } catch {fail(s, 'FAILED');}
        };
        void encode();
        return success(undefined);
    };
    const supported = (format: RecordFormat) => !disposed && (format === 'gif' || format === 'video') && host.supported();
    const api: ProjectRecorder = {
        supported, status,
        async prepare(input, signal) {
            const plan = input && parse(input);
            if (!plan) return failure('INVALID_PLAN');
            if (!supported(plan.format)) return failure('UNAVAILABLE');
            if (phase !== 'idle' || host.busy()) return failure('BUSY');
            if (signal.aborted) return failure('CANCELLED');
            const s = current = session(plan);
            const cancel = () => fail(s, 'CANCELLED');
            signal.addEventListener('abort', cancel, {once: true});
            s.abort.signal.addEventListener('abort', () => signal.removeEventListener('abort', cancel), {once: true});
            deadline(s, 120000, 'requesting');
            announce('requesting');
            const request = async () => {
                try {
                    const stream = await host.request(plan.format, plan.sound, s.abort.signal, () => {
                        if (s !== current) return;
                        if (phase === 'recording') void finish(s);
                        else if (phase !== 'finishing') cancel();
                    }, () => fail(s, 'OTHER_SURFACE'));
                    if (s !== current) return release(stream);
                    s.stream = stream;
                    const track = stream.getVideoTracks()[0];
                    if (!track || track.readyState === 'ended') return fail(s, 'ENDED');
                    const ended = () => fail(s, 'ENDED');
                    track.addEventListener('ended', ended, {once: true});
                    s.abort.signal.addEventListener('abort', () => track.removeEventListener('ended', ended), {once: true});
                    deadline(s, 120000, 'armed');
                    announce('armed');
                    s.prepared.resolve(success(undefined));
                } catch (e) {
                    fail(s, e instanceof RecordError ? e.problem.toUpperCase().replace('-', '_') : 'FAILED');
                }
            };
            if (current === s) void request();
            return s.prepared.promise;
        },
        start() {
            if (!current || phase !== 'armed' || current.plan.from !== null) return failure('NOT_ARMED');
            return begin(current);
        },
        mark(name) {
            if (!current) return;
            const id = key(name);
            if (phase === 'armed' && id === current.plan.from) begin(current);
            else if (phase === 'recording' && id === current.plan.until) void finish(current);
        },
        stop() {
            if (current && (phase === 'recording' || phase === 'finishing')) return finish(current);
            return Promise.resolve(failure('NOT_RECORDING'));
        },
        cancel() {
            if (current && (phase === 'requesting' || phase === 'armed')) fail(current, 'CANCELLED');
        },
        subscribe(fn) {
            if (!disposed) listeners.add(fn);
            return () => {listeners.delete(fn);};
        },
        bindRecording(kind, event) {
            if (disposed || !host.events || !Object.hasOwn(sources, kind)) return failure('UNAVAILABLE');
            const id = event?.symbolId;
            if (!id) return failure('INVALID_EVENT');
            const group = bindings.get(kind) ?? new Map<string, () => void>();
            const existing = group.get(id);
            if (existing) return success(existing);
            let bound: Result<() => void>;
            try {bound = host.events.bind(sources[kind], {symbolId: id});}
            catch {return failure('UNAVAILABLE');}
            if (!bound.ok) return bound;
            const off = () => {
                if (group.get(id) !== off) return;
                group.delete(id);
                try {bound.value();} catch {}
            };
            group.set(id, off);
            bindings.set(kind, group);
            return success(off);
        }
    };
    const reset = () => {
        listeners.clear();
        for (const group of bindings.values()) for (const off of group.values()) off();
        bindings.clear();
        if (current) fail(current, 'CANCELLED', true);
        phase = 'idle';
        result = error = delivery = undefined;
    };
    return {api, reset, lastDelivery: () => delivery, dispose() {disposed = true; reset();}};
}

const busy = new WeakSet<Document>();
export const occupied = (document: Document) => busy.has(document);
export function claim(document: Document) {
    if (busy.has(document)) return;
    busy.add(document);
    let live = true;
    return () => {
        if (live) busy.delete(document);
        live = false;
    };
}
