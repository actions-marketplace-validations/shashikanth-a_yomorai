import { deflateSync, inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';

/** A decoded image: RGBA, 4 bytes per pixel, in its own zero-offset buffer. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Width and height from the header, without decoding the image. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 24 || SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * VISUAL-006: decodes the images browsers produce for screenshots (8-bit RGB or RGBA, not interlaced)
 * with one native inflate and a tight unfilter loop; anything else goes through the general decoder.
 * Both give the same pixels: PNG is lossless and the format leaves no room for interpretation here.
 */
export function decodePng(bytes: Uint8Array): Raster {
  return decodeScreenshotPng(bytes) ?? decodeGeneral(bytes);
}

function decodeGeneral(bytes: Uint8Array): Raster {
  const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  // Copied so the pixel data starts at offset 0 of its buffer, which 32-bit views need.
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

/** The fast path; null when the image is not a plain 8-bit RGB(A) image. */
export function decodeScreenshotPng(bytes: Uint8Array): Raster | null {
  const size = pngSize(bytes);
  if (!size) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idat: Uint8Array[] = [];
  let colorType = -1;
  for (let at = 8; at + 8 <= bytes.byteLength;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      const bitDepth = body[8],
        interlace = body[12];
      colorType = body[9]!;
      if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) return null;
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    // Transparency or a palette would change how pixels are read: leave those to the general decoder.
    else if (type === 'tRNS' || type === 'PLTE') return null;
    at += 12 + length;
  }
  if (colorType < 0 || idat.length === 0) return null;
  const { width, height } = size;
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  let raw: Uint8Array;
  try {
    raw = new Uint8Array(inflateSync(idat.length === 1 ? idat[0]! : concat(idat)));
  } catch {
    return null;
  }
  if (raw.byteLength < height * (stride + 1)) return null;
  // Rows are reconstructed in place: every filter refers only to bytes already reconstructed.
  const row = stride + 1;
  for (let y = 0; y < height; y++) {
    const at = y * row + 1;
    const filter = raw[at - 1]!;
    if (filter === 0) continue;
    if (filter === 1) {
      for (let i = at + channels, end = at + stride; i < end; i++) raw[i] = (raw[i]! + raw[i - channels]!) & 255;
    } else if (filter === 2) {
      if (y > 0) for (let i = at, end = at + stride; i < end; i++) raw[i] = (raw[i]! + raw[i - row]!) & 255;
    } else if (filter === 3) {
      for (let i = at, end = at + channels; i < end; i++) raw[i] = (raw[i]! + ((y > 0 ? raw[i - row]! : 0) >> 1)) & 255;
      for (let i = at + channels, end = at + stride; i < end; i++) raw[i] = (raw[i]! + ((raw[i - channels]! + (y > 0 ? raw[i - row]! : 0)) >> 1)) & 255;
    } else if (filter === 4) {
      if (y === 0) {
        // Without a row above, Paeth reduces to the left neighbour.
        for (let i = at + channels, end = at + stride; i < end; i++) raw[i] = (raw[i]! + raw[i - channels]!) & 255;
      } else {
        for (let i = at, end = at + channels; i < end; i++) raw[i] = (raw[i]! + raw[i - row]!) & 255;
        for (let i = at + channels, end = at + stride; i < end; i++) {
          const a = raw[i - channels]!,
            b = raw[i - row]!,
            c = raw[i - row - channels]!;
          let pa = b - c,
            pb = a - c,
            pc = a + b - c - c;
          if (pa < 0) pa = -pa;
          if (pb < 0) pb = -pb;
          if (pc < 0) pc = -pc;
          raw[i] = (raw[i]! + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
        }
      }
    } else return null;
  }
  const out = new Uint8Array(width * height * 4);
  if (channels === 4) {
    for (let y = 0; y < height; y++) out.set(raw.subarray(y * row + 1, y * row + 1 + stride), y * stride);
  } else {
    for (let y = 0; y < height; y++) {
      for (let s = y * row + 1, d = y * width * 4, end = s + stride; s < end; s += 3, d += 4) {
        out[d] = raw[s]!;
        out[d + 1] = raw[s + 1]!;
        out[d + 2] = raw[s + 2]!;
        out[d + 3] = 255;
      }
    }
  }
  return { width, height, data: out };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/**
 * Encodes an RGBA raster. Difference masks are mostly transparent, so rows are stored unfiltered at the
 * fastest compression level: the cost is a little size, not time (VISUAL-006).
 */
export function encodePng(raster: Raster): Uint8Array {
  const { width, height, data } = raster;
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  return concat([new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 1 }))), chunk('IEND', new Uint8Array(0))]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.byteLength);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + body.byteLength; i++) crc = CRC_TABLE[(crc ^ out[i]!) & 255]! ^ (crc >>> 8);
  view.setUint32(8 + body.byteLength, (crc ^ 0xffffffff) >>> 0);
  return out;
}
