// SPDX-License-Identifier: MPL-2.0
export type RecordFormat = 'video' | 'gif';
export interface Area {left: number; top: number; width: number; height: number}
/** `tour` is the guide's tour. A mark is a name written in its script. */
export type RecordStart = {on: 'now'} | {on: 'tour'} | {on: 'mark'; name: string};
export type RecordEnd = {on: 'stop'} | {on: 'tour'} | {on: 'mark'; name: string} | {on: 'seconds'; seconds: number};
export interface RecordOptions {format: RecordFormat; start: RecordStart; end: RecordEnd; sound: boolean; area?: Area}

/** A GIF grows quickly and social sites refuse large ones. */
export const longest: Record<RecordFormat, number> = {video: 600, gif: 60};
export const smallest = 64;

export function limitSeconds(format: RecordFormat, end: RecordEnd) {
    return end.on === 'seconds' ? Math.min(longest[format], end.seconds) : longest[format];
}

/** Keeps the size while the area fits, and moves it before shrinking it. */
export function fitArea(area: Area, view: {width: number; height: number}): Area {
    const width = Math.round(Math.max(Math.min(smallest, view.width), Math.min(area.width, view.width)));
    const height = Math.round(Math.max(Math.min(smallest, view.height), Math.min(area.height, view.height)));
    return {width, height, left: Math.round(Math.max(0, Math.min(area.left, view.width - width))),
        top: Math.round(Math.max(0, Math.min(area.top, view.height - height)))};
}

/** Video encoders need even sides. Nothing is ever enlarged. */
export function outputSize(width: number, height: number, longestSide: number) {
    const scale = Math.min(1, longestSide / Math.max(width, height));
    const even = (value: number) => Math.max(2, Math.floor(value * scale / 2) * 2);
    return {width: even(width), height: even(height)};
}

/**
 * `record=video` or `record=gif` opens the recorder with the settings of a link. It only fills in the form:
 * recording still needs the reader's click and the browser's own permission.
 */
export function readRecordRequest(pageURL: string): RecordOptions | undefined {
    const query = new URL(pageURL).searchParams;
    const format = query.get('record');
    if (format !== 'video' && format !== 'gif') return;
    const name = (key: string) => (query.get(key) || '').slice(0, 100) || undefined;
    const from = name('record_from'), until = name('record_until');
    const seconds = Number(query.get('record_seconds'));
    const touring = query.has('tour') || query.has('tour_url');
    const area = (query.get('record_area') || '').split(',').map(Number);
    return {
        format, sound: false,
        start: from ? {on: 'mark', name: from} : touring ? {on: 'tour'} : {on: 'now'},
        end: seconds > 0 && Number.isFinite(seconds) ? {on: 'seconds', seconds: Math.min(seconds, longest[format])} :
            until ? {on: 'mark', name: until} : touring ? {on: 'tour'} : {on: 'stop'},
        ...(area.length === 4 && area.every(value => Number.isFinite(value) && value >= 0) && area[2]! > 0 && area[3]! > 0 &&
            {area: {left: area[0]!, top: area[1]!, width: area[2]!, height: area[3]!}})
    };
}

export type RecordProblem = 'unsupported' | 'denied' | 'other-surface' | 'failed';
export class RecordError extends Error {
    readonly problem: RecordProblem;
    constructor(problem: RecordProblem, cause?: unknown) {super(problem, {cause}); this.problem = problem;}
}
