// SPDX-License-Identifier: MPL-2.0
import {applyPalette, GIFEncoder, quantize} from 'gifenc';

/** Frame times in a GIF are hundredths of a second, and viewers slow down anything under two. */
const centiseconds = (ms: number) => Math.max(2, Math.round(ms / 10));

/**
 * Encodes while recording, so a long recording never holds its frames in memory. The editor is mostly
 * still: a frame stores only the pixels that changed, and one without changes only lengthens the last.
 */
export function createGif(width: number, height: number) {
    const encoder = GIFEncoder();
    let shown: Uint32Array | undefined;
    let waiting: {index: Uint8Array; palette: number[][]; clear: boolean; at: number} | undefined;
    let written = 0;
    let origin = 0;
    const write = (until: number) => {
        if (!waiting) return;
        // Round the end time, not each length, so that the errors do not add up.
        const end = Math.max(written + 2, centiseconds(until - origin));
        encoder.writeFrame(waiting.index, width, height, {palette: waiting.palette, delay: (end - written) * 10,
            transparent: waiting.clear, transparentIndex: waiting.clear ? waiting.palette.length - 1 : 0, dispose: 1});
        written = end;
        waiting = undefined;
    };
    return {
        add(rgba: Uint8ClampedArray, at: number) {
            const next = new Uint32Array(rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength));
            if (!shown) {
                const palette = quantize(rgba, 256);
                waiting = {index: applyPalette(rgba, palette), palette, clear: false, at};
                shown = next; origin = at;
                return;
            }
            const changed: number[] = [];
            for (let i = 0; i < next.length; i++) if (next[i] !== shown[i]) changed.push(i);
            if (!changed.length) return;
            write(at);
            const colors = new Uint32Array(changed.length);
            changed.forEach((pixel, i) => {colors[i] = next[pixel]!;});
            const bytes = new Uint8Array(colors.buffer);
            const palette = quantize(bytes, 255);
            const picked = applyPalette(bytes, palette);
            const index = new Uint8Array(next.length).fill(palette.length);
            changed.forEach((pixel, i) => {index[pixel] = picked[i]!;});
            waiting = {index, palette: [...palette, [0, 0, 0]], clear: true, at};
            shown = next;
        },
        finish(at: number) {
            write(at);
            encoder.finish();
            return new Blob([encoder.bytes()], {type: 'image/gif'});
        }
    };
}
