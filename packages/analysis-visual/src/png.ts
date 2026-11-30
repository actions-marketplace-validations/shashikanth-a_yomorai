import { PNG } from 'pngjs';

/** A decoded image: RGBA, 4 bytes per pixel, in its own zero-offset buffer. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

export function decodePng(bytes: Uint8Array): Raster {
  const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  // Copied so the pixel data starts at offset 0 of its buffer, which 32-bit views need.
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

export function encodePng(raster: Raster): Uint8Array {
  const png = new PNG({ width: raster.width, height: raster.height });
  png.data = Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.byteLength);
  return new Uint8Array(PNG.sync.write(png));
}
