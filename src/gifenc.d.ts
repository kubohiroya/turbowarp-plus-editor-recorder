declare module 'gifenc' {
    type Palette = number[][];
    interface FrameOptions {palette?: Palette; delay?: number; transparent?: boolean; transparentIndex?: number; dispose?: number; repeat?: number}
    export function GIFEncoder(): {
        writeFrame(index: Uint8Array, width: number, height: number, options?: FrameOptions): void;
        finish(): void;
        bytes(): Uint8Array<ArrayBuffer>;
    };
    export function quantize(rgba: Uint8Array | Uint8ClampedArray, colors: number, options?: {format?: string}): Palette;
    export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: Palette, format?: string): Uint8Array;
}
